import datetime
import logging
import threading
from typing import Dict, Any, List, Optional
from sqlalchemy import tuple_
from sqlalchemy.orm import Session
from app.services.dashboard_cache import invalidate_dashboard

from app.models.student import Student
from app.models.pull_request import PullRequest
from app.models.tracking_scope import TrackingScope
from app.models.sync_log import SyncLog
from app.services.github_client import GitHubAuthenticationError, GitHubClient, GitHubRateLimitError
from app.services.pr_discovery import PRDiscoveryEngine
from app.services.pr_processor import process_pull_request_payload

logger = logging.getLogger("opentrack.sync")

# In-memory synchronization lock set to prevent overlapping syncs for the same student
_active_sync_locks: set[int] = set()
_lock_mutex = threading.Lock()


class StudentAlreadySyncingError(Exception):
    """Raised when a sync is already running for the given student."""
    pass


class SyncService:
    """
    Orchestrates full and incremental pull request synchronization for students.
    Maintains a complete local contribution database with accurate timestamps.
    """

    def __init__(self, db: Session, github_client: Optional[GitHubClient] = None):
        self.db = db
        self.github_client = github_client or GitHubClient()
        self.discovery_engine = PRDiscoveryEngine(self.github_client)

    def _acquire_student_lock(self, student_id: int) -> bool:
        with _lock_mutex:
            if student_id in _active_sync_locks:
                return False
            _active_sync_locks.add(student_id)
            return True

    def _release_student_lock(self, student_id: int):
        with _lock_mutex:
            _active_sync_locks.discard(student_id)

    def sync_student(self, student_id: int, force_full: bool = False) -> Dict[str, Any]:
        """
        Synchronize pull requests for an individual student.
        - If first sync or force_full=True: runs initial full historical sync.
        - Otherwise: runs smart incremental sync (recent activity + refreshes previously open PRs).
        Idempotent and thread-safe.
        """
        student = self.db.query(Student).filter(Student.id == student_id).first()
        if not student:
            raise ValueError(f"Student with ID {student_id} not found.")

        if not self._acquire_student_lock(student_id):
            raise StudentAlreadySyncingError(
                f"Synchronization is already in progress for student {student.github_username}."
            )

        try:
            return self._sync(student, force_full)
        finally:
            self._release_student_lock(student_id)

    def _sync(self, student, force_full):
        student_id, username, last_sync = student.id, student.github_username, student.last_synced_at
        is_full_sync = force_full or last_sync is None
        scopes_data = [
            {"scope_type": kind, "scope_value": value}
            for kind, value in self.db.query(TrackingScope.scope_type, TrackingScope.scope_value)
            .filter(TrackingScope.is_active.is_(True))
        ] or [{"scope_type": "global", "scope_value": "*"}]
        open_prs = []
        if not is_full_sync:
            open_prs = self.db.query(
                PullRequest.repository_owner, PullRequest.repository_name, PullRequest.pr_number,
            ).filter(PullRequest.student_id == student_id, PullRequest.status == "OPEN").all()
        sync_log = SyncLog(student_id=student_id, status="IN_PROGRESS")
        self.db.add(sync_log)
        self.db.flush()
        log_id = sync_log.id
        # Release the DB connection before paginating GitHub or sleeping for rate limits.
        self.db.commit()

        try:
            discovered_prs: List[tuple] = []
            is_complete = True

            # Step 2: PR Discovery
            if is_full_sync:
                logger.info("Executing FULL historical sync for student %s", username)
                discovered_prs, is_complete = self.discovery_engine.discover_all_for_student(
                    username=username,
                    active_scopes=scopes_data
                )
            else:
                # Incremental sync: search recent PRs (since last_synced_at - 2 days buffer)
                overlap_buffer = datetime.timedelta(days=2)
                since_dt = last_sync - overlap_buffer
                since_str = since_dt.strftime("%Y-%m-%d") if since_dt else None

                logger.info("Executing INCREMENTAL sync for student %s (since %s)", username, since_str)
                # Discover new or updated PRs in date window
                for scope in scopes_data:
                    scope_type = scope.get("scope_type", "global")
                    scope_val = scope.get("scope_value", "*")
                    items, complete = self.discovery_engine.search_scope(
                        username=username,
                        scope_type=scope_type,
                        scope_value=scope_val,
                        date_from=since_str,
                        date_field="updated"
                    )
                    if not complete:
                        is_complete = False
                    for item in items:
                        owner, repo, pr_num = self.discovery_engine.parse_repo_and_number_from_item(item)
                        discovered_prs.append((owner, repo, pr_num, item))

            # Deduplicate discovered pointers
            dedup_targets: Dict[str, tuple] = {}
            for owner, repo, pr_number, item in discovered_prs:
                key = f"{owner.lower()}/{repo.lower()}#{pr_number}"
                dedup_targets[key] = (owner, repo, pr_number, item)

            for owner, repo, number in open_prs:
                key = f"{owner.lower()}/{repo.lower()}#{number}"
                dedup_targets.setdefault(key, (owner, repo, number, None))

            payloads = []
            for owner, repo, number, item in dedup_targets.values():
                if item and all(k in item for k in ("node_id", "id", "created_at", "html_url", "state")):
                    payload = item
                else:
                    try:
                        payload = self.github_client.get_pull_request_details(owner, repo, number)
                    except (GitHubAuthenticationError, GitHubRateLimitError):
                        raise
                    except Exception as exc:
                        logger.warning("PR unavailable %s/%s#%d: %s", owner, repo, number, exc)
                        is_complete = False
                        continue
                payloads.append((payload, process_pull_request_payload(payload, student_id, username)))

            new_count, updated_count = self._save_prs(payloads)
            sync_log.discovered_count = len(dedup_targets)
            sync_log.is_complete = is_complete

            # Step 5: Finalize sync log and update student last_synced_at
            finished_utc = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
            sync_log.finished_at = finished_utc
            sync_log.new_pr_count = new_count
            sync_log.updated_pr_count = updated_count
            sync_log.status = "SUCCESS" if sync_log.is_complete else "PARTIAL"

            if is_complete:
                student.last_synced_at = finished_utc
            self.db.commit()
            invalidate_dashboard()

            return {
                "sync_log_id": log_id,
                "student_id": student_id,
                "username": username,
                "sync_type": "FULL" if is_full_sync else "INCREMENTAL",
                "status": "SUCCESS" if is_complete else "PARTIAL",
                "discovered": len(dedup_targets),
                "new_prs": new_count,
                "updated_prs": updated_count,
                "is_complete": is_complete
            }

        except Exception as e:
            self.db.rollback()
            finished_utc = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
            sync_log.finished_at = finished_utc
            sync_log.status = "FAILED"
            sync_log.is_complete = False
            sync_log.error_message = str(e)
            self.db.commit()
            logger.error("Synchronization failed for student %s: %s", username, e, exc_info=True)
            raise

    def _save_prs(self, payloads):
        """Fetch identity matches in chunks and let the ORM batch writes at commit."""
        new = updated = 0
        detail_keys = {"base_branch": "base", "head_branch": "head", "merged_by": "merged_by",
                       "commits": "commits", "additions": "additions", "deletions": "deletions",
                       "changed_files": "changed_files", "review_comments": "review_comments"}
        for offset in range(0, len(payloads), 250):
            batch = payloads[offset:offset+250]
            nodes = [row["github_node_id"] for _, row in batch]
            pairs = [(row["repository_full_name"], row["pr_number"]) for _, row in batch]
            existing = self.db.query(PullRequest).filter(
                PullRequest.github_node_id.in_(nodes) |
                tuple_(PullRequest.repository_full_name, PullRequest.pr_number).in_(pairs)
            ).all()
            by_node = {pr.github_node_id: pr for pr in existing}
            by_pair = {(pr.repository_full_name, pr.pr_number): pr for pr in existing}
            for payload, row in batch:
                pair = row["repository_full_name"], row["pr_number"]
                pr = by_node.get(row["github_node_id"]) or by_pair.get(pair)
                if pr is None:
                    self.db.add(PullRequest(**row))
                    new += 1
                    continue
                for name, value in row.items():
                    # GitHub search omits detail-only fields. Preserve known values, including real zeroes.
                    if name in detail_keys and detail_keys[name] not in payload:
                        continue
                    setattr(pr, name, value)
                updated += 1
        return new, updated

    def sync_all_active_students(self, force_full: bool = False) -> List[Dict[str, Any]]:
        """Synchronize all active students sequentially."""
        active_students = self.db.query(Student).filter(Student.is_active == True).all()
        results = []
        for s in active_students:
            try:
                res = self.sync_student(s.id, force_full=force_full)
                results.append(res)
            except GitHubAuthenticationError:
                # All students in this run use the same credential.
                raise
            except Exception as e:
                results.append({
                    "student_id": s.id,
                    "username": s.github_username,
                    "status": "FAILED",
                    "error": str(e)
                })
        return results
