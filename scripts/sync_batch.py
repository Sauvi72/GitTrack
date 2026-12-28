#!/usr/bin/env python3
"""
Standalone batch synchronization engine for OpenTrack.
Designed to run on GitHub Actions (or locally) against Neon PostgreSQL.

Features:
- Reclaims expired job leases from interrupted runs
- Enqueues due active students into persistent sync_jobs
- Atomically claims bounded batches (FOR UPDATE SKIP LOCKED on PostgreSQL)
- Header-based GitHub API rate-limit pacing (Search API vs Core REST API)
- Time-budgeted execution with clean exit and automatic resume on next run
"""

import datetime
import logging
import os
import sys
import time
from pathlib import Path
from typing import List, Optional

# Ensure backend/ is importable
REPO_ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker, Session

from app.models import Student, SyncJob  # noqa: E402
from app.services.github_client import GitHubAuthenticationError, GitHubClient, GitHubRateLimitError  # noqa: E402
from app.services.sync_service import SyncService
from app.services.sync_queue import enqueue_students  # noqa: E402
from app.services.repository_stats import refresh_repository_stats

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
)
logger = logging.getLogger("opentrack.sync_batch")


def normalize_database_url(raw_url: str) -> str:
    url = raw_url.strip()
    if url.startswith("postgres://"):
        url = url.replace("postgres://", "postgresql+psycopg2://", 1)
    elif url.startswith("postgresql://") and not url.startswith("postgresql+"):
        url = url.replace("postgresql://", "postgresql+psycopg2://", 1)
    if url.startswith("postgresql") and "sslmode=" not in url and "localhost" not in url and "127.0.0.1" not in url:
        delimiter = "&" if "?" in url else "?"
        url = f"{url}{delimiter}sslmode=require"
    return url


class PacedGitHubClient(GitHubClient):
    """
    GitHubClient with centralized header-based rate-limit pacing.
    Separates Search API (30 req/min hard cap -> ~25 req/min target)
    from Core REST API (5,000 req/hr).
    """

    def __init__(self, token: Optional[str] = None, search_rpm_target: int = 25):
        super().__init__(token=token)
        self.min_search_interval = 60.0 / max(1, search_rpm_target)
        self._last_search_ts = 0.0

    def _request(self, method: str, path: str, params=None, **kwargs):
        is_search = path.startswith("/search")
        if is_search:
            elapsed = time.monotonic() - self._last_search_ts
            if elapsed < self.min_search_interval:
                time.sleep(self.min_search_interval - elapsed)
            self._last_search_ts = time.monotonic()
        return super()._request(method, path, params=params, **kwargs)


def reclaim_expired_leases(db: Session, now_utc: datetime.datetime) -> int:
    """Reset running jobs whose lease expired (e.g. runner killed/timed out)."""
    expired = (
        db.query(SyncJob)
        .filter(
            SyncJob.status == "running",
            SyncJob.locked_until.isnot(None),
            SyncJob.locked_until < now_utc,
        )
        .all()
    )
    for job in expired:
        job.status = "pending"
        job.locked_until = None
        job.locked_by = None
        job.available_at = now_utc
        job.last_error = "Previous runner lease expired; reclaimed for retry."
    if expired:
        db.commit()
        logger.warning("Reclaimed %d expired sync job(s).", len(expired))
    return len(expired)


def enqueue_due_students(db: Session, interval_minutes: int, now_utc: datetime.datetime) -> int:
    """Enqueue active students that have never been synced or are past interval_minutes."""
    cutoff = now_utc - datetime.timedelta(minutes=interval_minutes)
    return enqueue_students(db, cutoff=cutoff)


def claim_batch(
    db: Session,
    batch_size: int,
    runner_id: str,
    lease_minutes: int = 15,
) -> List[SyncJob]:
    """Claim up to batch_size pending jobs atomically (SKIP LOCKED on PostgreSQL)."""
    now_utc = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
    lease_until = now_utc + datetime.timedelta(minutes=lease_minutes)

    query = (
        db.query(SyncJob)
        .filter(
            SyncJob.status == "pending",
            SyncJob.available_at <= now_utc,
        )
        .order_by(SyncJob.priority.desc(), SyncJob.available_at.asc(), SyncJob.id.asc())
        .limit(batch_size)
    )

    dialect_name = db.bind.dialect.name if db.bind else ""
    if dialect_name == "postgresql":
        query = query.with_for_update(skip_locked=True)

    jobs = query.all()
    for job in jobs:
        job.status = "running"
        job.locked_by = runner_id
        job.locked_until = lease_until
        job.attempts += 1

    if jobs:
        db.commit()
    return jobs


def run_batch(
    db: Session,
    github_client: GitHubClient,
    batch_size: int = 80,
    interval_minutes: int = 240,
    max_runtime_seconds: int = 600,
    runner_id: str = "local-runner",
) -> dict:
    start_time = time.monotonic()
    now_utc = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)

    reclaimed = reclaim_expired_leases(db, now_utc)
    enqueued = enqueue_due_students(db, interval_minutes, now_utc)
    jobs = claim_batch(db, batch_size=batch_size, runner_id=runner_id)

    summary = {
        "reclaimed": reclaimed,
        "enqueued": enqueued,
        "claimed": len(jobs),
        "completed": 0,
        "partial": 0,
        "failed": 0,
        "deferred": 0,
        "rate_limited": False,
    }

    if not jobs:
        logger.info("No pending sync jobs to process.")
        return summary

    service = SyncService(db=db, github_client=github_client)
    claimed_ids = [job.id for job in jobs]
    lease = jobs[0].locked_until

    for idx, job in enumerate(jobs):
        job_id = job.id
        job_student_id = job.student_id
        elapsed = time.monotonic() - start_time
        if elapsed >= max_runtime_seconds:
            logger.warning(
                "Max runtime budget (%ds) reached after %d/%d jobs; deferring remaining jobs.",
                max_runtime_seconds,
                idx,
                len(jobs),
            )
            for rem in jobs[idx:]:
                rem.status = "pending"
                rem.locked_by = None
                rem.locked_until = None
                summary["deferred"] += 1
            db.commit()
            break

        try:
            force_full = job.job_type == "full_sync"
            result = service.sync_student(job_student_id, force_full=force_full)
            job.status = {"SUCCESS": "completed", "PARTIAL": "partial"}.get(result.get("status"), "failed")
            job.completed_at = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
            job.locked_by = None
            job.locked_until = None
            job.last_error = result.get("error")
            db.commit()
            if job.status == "partial":
                summary["partial"] += 1
            elif job.status == "completed":
                summary["completed"] += 1
            else:
                summary["failed"] += 1
        except GitHubAuthenticationError as exc:
            db.rollback()
            owned = db.query(SyncJob).filter(
                SyncJob.status == "running", SyncJob.locked_by == runner_id, SyncJob.locked_until == lease,
            )
            owned.filter(SyncJob.id == job_id).update(dict(
                status="failed", last_error=exc.code, locked_by=None, locked_until=None,
                completed_at=datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None),
            ), synchronize_session=False)
            # Unstarted jobs did not consume an attempt. Release them for the next run.
            owned.filter(SyncJob.id.in_(claimed_ids[idx + 1:])).update(dict(
                status="pending", attempts=SyncJob.attempts - 1, locked_by=None, locked_until=None,
            ), synchronize_session=False)
            db.commit()
            raise
        except GitHubRateLimitError as rate_err:
            db.rollback()
            logger.warning("GitHub rate limit hit during job %d: %s", job_id, rate_err)
            summary["rate_limited"] = True
            reset_dt = (
                datetime.datetime.fromtimestamp(rate_err.reset_time, tz=datetime.timezone.utc).replace(tzinfo=None)
                if rate_err.reset_time
                else datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None) + datetime.timedelta(minutes=2)
            )
            for rem in jobs[idx:]:
                rem.status = "pending"
                rem.available_at = reset_dt
                rem.locked_by = None
                rem.locked_until = None
                rem.last_error = str(rate_err)
                summary["deferred"] += 1
            db.commit()
            break
        except Exception as exc:
            db.rollback()
            logger.error("Sync job %d (student %d) failed: %s", job_id, job_student_id, exc)
            failed_job = db.query(SyncJob).filter(SyncJob.id == job_id).first()
            if failed_job:
                backoff_mins = min(60, 2 ** min(failed_job.attempts, 5))
                now_err = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
                if failed_job.attempts >= 3:
                    failed_job.status = "failed"
                    failed_job.completed_at = now_err
                else:
                    failed_job.status = "pending"
                    failed_job.available_at = now_err + datetime.timedelta(minutes=backoff_mins)
                failed_job.locked_by = None
                failed_job.locked_until = None
                failed_job.last_error = str(exc)
                db.commit()
            summary["failed"] += 1

    logger.info("Batch sync summary: %s", summary)
    return summary


def main() -> int:
    raw_db_url = os.getenv("DATABASE_URL")
    if not raw_db_url:
        logger.error("DATABASE_URL environment variable is required.")
        return 1

    db_url = normalize_database_url(raw_db_url)
    github_token = os.getenv("GITHUB_TOKEN") or os.getenv("GITHUB_PAT") or ""
    batch_size = int(os.getenv("SYNC_BATCH_SIZE", "80"))
    interval_minutes = int(os.getenv("SYNC_INTERVAL_MINUTES", "240"))
    max_runtime_seconds = int(os.getenv("MAX_RUNTIME_SECONDS", "600"))
    runner_id = f"gha-run-{os.getenv('GITHUB_RUN_ID', 'local')}"

    engine_kwargs = {"echo": False, "future": True}
    if not db_url.startswith("sqlite"):
        engine_kwargs["pool_pre_ping"] = True
        engine_kwargs["pool_recycle"] = 300

    engine = create_engine(db_url, **engine_kwargs)
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine, expire_on_commit=False)

    db = SessionLocal()
    try:
        client = PacedGitHubClient(token=github_token, search_rpm_target=25)
        deadline = time.monotonic() + max_runtime_seconds
        summary = run_batch(
            db=db,
            github_client=client,
            batch_size=batch_size,
            interval_minutes=interval_minutes,
            max_runtime_seconds=max_runtime_seconds,
            runner_id=runner_id,
        )
        # Optional metadata uses leftover time only, after student sync has committed.
        if client.token and not summary["rate_limited"] and time.monotonic() + 6 < deadline:
            try:
                client.max_retries = 1
                count = refresh_repository_stats(db, client, min(deadline, time.monotonic() + 30))
                logger.info("Updated %d repository records.", count)
            except GitHubAuthenticationError:
                raise
            except Exception:
                db.rollback()
                logger.warning("Repository metadata refresh deferred. Student sync is complete.", exc_info=True)
        return 0
    except GitHubAuthenticationError:
        logger.error("GitHub rejected the sync token. Check GH_PAT in Actions or GITHUB_TOKEN locally.")
        return 1
    finally:
        db.close()


if __name__ == "__main__":
    raise SystemExit(main())
