import datetime
from typing import Dict, Any, List, Optional, Tuple
import zoneinfo
from sqlalchemy.orm import Session
from sqlalchemy import func, desc, case, select

from app.core.config import settings
from app.models.student import Student
from app.models.pull_request import PullRequest
from app.models.sync_log import SyncLog


def get_timezone_bounds(
    date_range: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    tz_name: Optional[str] = None
) -> Tuple[Optional[datetime.datetime], Optional[datetime.datetime]]:
    """
    Computes [start_dt_utc_naive, end_dt_utc_naive] for SQL comparison based on
    calendar boundaries in the specified local timezone (default Asia/Kolkata).
    """
    tz_str = tz_name or settings.DEFAULT_TIMEZONE or "Asia/Kolkata"
    try:
        tz = zoneinfo.ZoneInfo(tz_str)
    except Exception:
        tz = zoneinfo.ZoneInfo("Asia/Kolkata")

    now_local = datetime.datetime.now(tz)
    start_local = None
    end_local = None

    normalized_range = (date_range or "").lower().strip()

    if normalized_range in ("today", "yesterday"):
        start_local = now_local.replace(hour=0, minute=0, second=0, microsecond=0)
        if normalized_range == "yesterday":
            start_local -= datetime.timedelta(days=1)
        end_local = start_local + datetime.timedelta(days=1, microseconds=-1)
    elif normalized_range in ("7d", "1w", "last_7_days", "last 7 days"):
        start_local = now_local - datetime.timedelta(days=7)
        end_local = now_local
    elif normalized_range in ("this_week", "this week"):
        # Local Monday 00:00:00
        monday = now_local - datetime.timedelta(days=now_local.weekday())
        start_local = monday.replace(hour=0, minute=0, second=0, microsecond=0)
        end_local = now_local
    elif normalized_range in ("this_month", "this month"):
        start_local = now_local.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        end_local = now_local
    elif normalized_range in ("30d", "1m"):
        start_local = now_local - datetime.timedelta(days=30)
        end_local = now_local
    elif normalized_range == "90d":
        start_local = now_local - datetime.timedelta(days=90)
        end_local = now_local
    elif normalized_range in ("this_year", "this year"):
        start_local = now_local.replace(month=1, day=1, hour=0, minute=0, second=0, microsecond=0)
        end_local = now_local
    elif normalized_range == "1y":
        start_local = now_local - datetime.timedelta(days=365)
        end_local = now_local

    if date_from:
        try:
            # Parse YYYY-MM-DD or ISO
            if len(date_from) == 10:
                y, m, d = [int(p) for p in date_from.split("-")]
                start_local = datetime.datetime(y, m, d, 0, 0, 0, tzinfo=tz)
            else:
                dt = datetime.datetime.fromisoformat(date_from)
                if dt.tzinfo is None:
                    dt = dt.replace(tzinfo=tz)
                start_local = dt
        except Exception:
            pass

    if date_to:
        try:
            if len(date_to) == 10:
                y, m, d = [int(p) for p in date_to.split("-")]
                # End of day 23:59:59.999999
                end_local = datetime.datetime(y, m, d, 23, 59, 59, 999999, tzinfo=tz)
            else:
                dt = datetime.datetime.fromisoformat(date_to)
                if dt.tzinfo is None:
                    dt = dt.replace(tzinfo=tz)
                end_local = dt
        except Exception:
            pass

    start_utc = (
        start_local.astimezone(datetime.timezone.utc).replace(tzinfo=None)
        if start_local is not None
        else None
    )
    end_utc = (
        end_local.astimezone(datetime.timezone.utc).replace(tzinfo=None)
        if end_local is not None
        else None
    )

    return start_utc, end_utc


def apply_date_filter(
    query,
    date_column,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    date_range: Optional[str] = None,
    tz_name: Optional[str] = None
):
    """Apply UTC date bounds derived from local calendar boundaries."""
    start_utc, end_utc = get_timezone_bounds(
        date_range=date_range,
        date_from=date_from,
        date_to=date_to,
        tz_name=tz_name
    )

    if start_utc:
        query = query.filter(date_column >= start_utc)
    if end_utc:
        query = query.filter(date_column <= end_utc)

    return query


class AnalyticsService:
    """Service to compute platform-wide and student-specific contribution analytics locally from the DB."""

    def __init__(self, db: Session):
        self.db = db

    def get_dashboard_summary(
        self,
        date_range: Optional[str] = None,
        date_from: Optional[str] = None,
        date_to: Optional[str] = None,
        filter_by: str = "created",
        tz: Optional[str] = None,
        compact: bool = False,
    ) -> Dict[str, Any]:
        pr = PullRequest
        date_col = pr.merged_at if filter_by == "merged" else pr.created_at_github
        active_count = select(func.count(Student.id)).where(Student.is_active.is_(True)).scalar_subquery()
        metrics = self._active_prs(*self._counts(), active_count.label("students"))
        if not compact:
            last_sync = select(func.max(SyncLog.finished_at)).where(SyncLog.status == "SUCCESS").scalar_subquery()
            metrics = metrics.add_columns(
                func.count(pr.repository_full_name.distinct()).label("repos"),
                func.count(pr.organization_name.distinct()).label("orgs"),
                func.sum(pr.additions).label("additions"),
                func.sum(pr.deletions).label("deletions"),
                func.sum(pr.changed_files).label("files"),
                last_sync.label("last_sync"),
            )
        row = apply_date_filter(metrics, date_col, date_from, date_to, date_range, tz).one()
        summary = {
            "total_students": row.students,
            "total_prs": row.total,
            "merged_prs": row.merged,
            "open_prs": row.open_count,
            "closed_unmerged_prs": row.closed,
            "merge_percentage": round(100 * row.merged / row.total, 1) if row.total else 0.0,
        }
        if compact:
            return summary
        today = apply_date_filter(
            self._active_prs(*self._counts()), pr.created_at_github, date_range="today", tz_name=tz,
        ).one()
        return {
            **summary,
            "prs_today": today.total,
            "merged_today": today.merged,
            "open_today": today.open_count,
            "closed_unmerged_today": today.closed,
            "total_repositories": row.repos,
            "total_organizations": row.orgs,
            "total_additions": row.additions or 0,
            "total_deletions": row.deletions or 0,
            "total_changed_files": row.files or 0,
            "last_synced_at": row.last_sync.isoformat() if row.last_sync else None,
        }

    def _active_prs(self, *columns):
        return (self.db.query(*columns).select_from(PullRequest)
                .join(Student, Student.id == PullRequest.student_id)
                .filter(Student.is_active.is_(True)))

    @staticmethod
    def _counts():
        status = PullRequest.status
        return (
            func.count().label("total"),
            func.count().filter(status == "MERGED").label("merged"),
            func.count().filter(status == "OPEN").label("open_count"),
            func.count().filter(status == "CLOSED_UNMERGED").label("closed"),
        )

    def get_leaderboard(
        self, limit: int = 10, sort_by: str = "merged",
        date_range: Optional[str] = None, date_from: Optional[str] = None,
        date_to: Optional[str] = None, tz_name: Optional[str] = None
    ) -> List[Dict[str, Any]]:
        # Aggregate before joining. Keep students with no PRs, even for narrow ranges.
        sid, created = PullRequest.student_id, PullRequest.created_at_github
        period = apply_date_filter(
            self.db.query(sid, *self._counts()), created, date_from, date_to, date_range, tz_name,
        ).group_by(sid).subquery()
        today = apply_date_filter(
            self.db.query(sid, func.count().label("n")), created, date_range="today", tz_name=tz_name,
        ).group_by(sid).subquery()
        total = func.coalesce(period.c.total, 0)
        merged = func.coalesce(period.c.merged, 0)
        first, second = (total, merged) if sort_by == "total" else (merged, total)
        rows = (
            self.db.query(Student, total.label("total"), merged.label("merged"),
                          period.c.open_count, period.c.closed, today.c.n)
            .outerjoin(period, period.c.student_id == Student.id)
            .outerjoin(today, today.c.student_id == Student.id)
            .filter(Student.is_active.is_(True))
            .order_by(first.desc(), second.desc(), Student.id)
            .limit(limit).all()
        )
        return [{
            "student_id": student.id,
            "github_username": student.github_username,
            "display_name": student.display_name or student.github_username,
            "profile_url": student.profile_url,
            "total_prs": n, "merged_prs": m,
            "open_prs": opened or 0, "closed_unmerged_prs": closed or 0,
            "merge_percentage": round(100 * m / n, 1) if n else 0.0,
            "prs_today": today_count or 0,
            "last_synced_at": student.last_synced_at.isoformat() if student.last_synced_at else None,
        } for student, n, m, opened, closed, today_count in rows]

    def _local_bucket(self, unit, tz):
        created = PullRequest.created_at_github
        if self.db.get_bind().dialect.name == "postgresql":
            local = func.timezone(tz.key, func.timezone("UTC", created))
            return func.date_trunc(unit, local)
        # SQLite has no timezone database. Use the same zone rules as the filters.
        def local_bucket(value):
            date = datetime.datetime.fromisoformat(value).replace(tzinfo=datetime.timezone.utc).astimezone(tz)
            return date.strftime({"hour": "%Y-%m-%d %H:00", "day": "%Y-%m-%d", "month": "%Y-%m-01"}[unit])
        self.db.connection().connection.driver_connection.create_function("local_bucket", 1, local_bucket)
        return func.local_bucket(created)

    def get_activity_timeline(
        self, days: Optional[int] = None, date_range: Optional[str] = None,
        date_from: Optional[str] = None, date_to: Optional[str] = None,
        tz_name: Optional[str] = None
    ) -> List[Dict[str, Any]]:
        """Group by local creation time. Merged counts describe the same cohort of PRs."""
        import calendar
        tz = zoneinfo.ZoneInfo(tz_name or settings.DEFAULT_TIMEZONE)
        now = datetime.datetime.now(tz)
        key = (date_range or "").lower().strip().replace(" ", "_")
        unit, fmt = "day", "%Y-%m-%d"
        labels = []
        if days is not None:
            start = now.date() - datetime.timedelta(days=days - 1)
            date_from, date_to = start.isoformat(), now.date().isoformat()
            labels = [(start + datetime.timedelta(days=i)).isoformat() for i in range(days)]
        elif date_from or date_to:
            pass  # group custom ranges by local day, with no unbounded gap filling
        elif key == "today":
            unit, fmt = "hour", "%H:00"
            labels = [f"{i:02d}:00" for i in range(24)]
        elif key == "this_week":
            start = now.date() - datetime.timedelta(days=now.weekday())
            fmt = "%a (%m-%d)"
            labels = [(start + datetime.timedelta(days=i)).strftime(fmt) for i in range(7)]
        elif key == "this_month":
            labels = [now.replace(day=i).strftime(fmt) for i in range(1, calendar.monthrange(now.year, now.month)[1]+1)]
        elif key == "this_year":
            unit, fmt = "month", "%b"
            labels = list(calendar.month_abbr)[1:]
        elif key in ("", "all", "all_time", "1y"):
            unit, fmt = "month", "%Y-%m"

        bucket = self._local_bucket(unit, tz).label("bucket")
        query = apply_date_filter(
            self._active_prs(bucket, *self._counts()), PullRequest.created_at_github,
            date_from, date_to, date_range, tz.key,
        )
        data = {label: {"date": label, "created": 0, "merged": 0, "closed_unmerged": 0} for label in labels}
        for row in query.group_by(bucket).order_by(bucket):
            dt = datetime.datetime.fromisoformat(row.bucket) if isinstance(row.bucket, str) else row.bucket
            label = dt.strftime(fmt)
            data[label] = {"date": label, "created": row.total, "merged": row.merged, "closed_unmerged": row.closed}
        return list(data.values())

    def get_top_repositories(
        self,
        limit: int = 8,
        date_range: Optional[str] = None,
        date_from: Optional[str] = None,
        date_to: Optional[str] = None,
        tz_name: Optional[str] = None
    ) -> List[Dict[str, Any]]:
        """List repositories with the highest student PR counts within the specified date range."""
        start_utc, end_utc = get_timezone_bounds(
            date_range=date_range,
            date_from=date_from,
            date_to=date_to,
            tz_name=tz_name
        )
        query = self._active_prs(
            PullRequest.repository_full_name,
            func.count(PullRequest.id).label("total"),
            func.sum(case((PullRequest.status == "MERGED", 1), else_=0)).label("merged")
        )
        if start_utc:
            query = query.filter(PullRequest.created_at_github >= start_utc)
        if end_utc:
            query = query.filter(PullRequest.created_at_github <= end_utc)

        rows = (
            query.group_by(PullRequest.repository_full_name)
            .order_by(desc("total"))
            .limit(limit)
            .all()
        )

        return [
            {
                "repository": r.repository_full_name,
                "total_prs": int(r.total),
                "merged_prs": int(r.merged or 0)
            }
            for r in rows
        ]

    def get_top_organizations(
        self,
        limit: int = 8,
        date_range: Optional[str] = None,
        date_from: Optional[str] = None,
        date_to: Optional[str] = None,
        tz_name: Optional[str] = None
    ) -> List[Dict[str, Any]]:
        """List organizations with the highest student PR counts within the specified date range."""
        start_utc, end_utc = get_timezone_bounds(
            date_range=date_range,
            date_from=date_from,
            date_to=date_to,
            tz_name=tz_name
        )
        query = self._active_prs(
            PullRequest.organization_name,
            func.count(PullRequest.id).label("total"),
            func.sum(case((PullRequest.status == "MERGED", 1), else_=0)).label("merged")
        ).filter(PullRequest.organization_name.isnot(None))

        if start_utc:
            query = query.filter(PullRequest.created_at_github >= start_utc)
        if end_utc:
            query = query.filter(PullRequest.created_at_github <= end_utc)

        rows = (
            query.group_by(PullRequest.organization_name)
            .order_by(desc("total"))
            .limit(limit)
            .all()
        )

        return [
            {
                "organization": r.organization_name,
                "total_prs": int(r.total),
                "merged_prs": int(r.merged or 0)
            }
            for r in rows
        ]

    def get_student_statistics(
        self,
        student_id: int,
        date_range: Optional[str] = None,
        date_from: Optional[str] = None,
        date_to: Optional[str] = None,
        filter_by: str = "created",
        tz: Optional[str] = None
    ) -> Dict[str, Any]:
        """
        Calculates all 10 core metrics, breakdown by org and repo, daily timeline,
        and sync coverage status strictly from the local database.
        Zero GitHub API calls!
        """
        student = self.db.get(Student, student_id)
        if not student:
            return {}

        start_utc, end_utc = get_timezone_bounds(
            date_range=date_range,
            date_from=date_from,
            date_to=date_to,
            tz_name=tz
        )

        # Base query for this student
        date_col = PullRequest.merged_at if filter_by == "merged" else PullRequest.created_at_github
        query = self.db.query(PullRequest).filter(PullRequest.student_id == student_id)
        if start_utc:
            query = query.filter(date_col >= start_utc)
        if end_utc:
            query = query.filter(date_col <= end_utc)

        # Fetch only the fields used in the breakdown, without allocating ORM objects.
        prs = query.with_entities(
            PullRequest.status, PullRequest.additions, PullRequest.deletions, PullRequest.changed_files,
            PullRequest.repository_full_name, PullRequest.organization_name, PullRequest.created_at_github,
        ).all()
        total = len(prs)
        merged = sum(1 for p in prs if p.status == "MERGED")
        open_count = sum(1 for p in prs if p.status == "OPEN")
        closed_unmerged = sum(1 for p in prs if p.status == "CLOSED_UNMERGED")
        pct = round((merged / total * 100.0), 1) if total > 0 else 0.0

        additions = sum(p.additions for p in prs)
        deletions = sum(p.deletions for p in prs)
        changed_files = sum(p.changed_files for p in prs)

        merged_condition = (PullRequest.status == "MERGED") & PullRequest.merged_at.isnot(None)
        if start_utc:
            merged_condition &= PullRequest.merged_at >= start_utc
        if end_utc:
            merged_condition &= PullRequest.merged_at <= end_utc
        total_stored_all_time, prs_currently_open_overall, prs_merged_in_period = self.db.query(
            func.count(), func.count().filter(PullRequest.status == "OPEN"), func.count().filter(merged_condition)
        ).filter(PullRequest.student_id == student_id).one()

        # Repositories breakdown in filtered window
        repo_map: Dict[str, Dict[str, Any]] = {}
        for p in prs:
            if p.repository_full_name not in repo_map:
                repo_map[p.repository_full_name] = {
                    "repository": p.repository_full_name,
                    "total": 0,
                    "merged": 0,
                    "open": 0,
                    "closed_unmerged": 0
                }
            repo_map[p.repository_full_name]["total"] += 1
            if p.status == "MERGED":
                repo_map[p.repository_full_name]["merged"] += 1
            elif p.status == "OPEN":
                repo_map[p.repository_full_name]["open"] += 1
            elif p.status == "CLOSED_UNMERGED":
                repo_map[p.repository_full_name]["closed_unmerged"] += 1

        # Organizations breakdown in filtered window
        org_map: Dict[str, Dict[str, Any]] = {}
        for p in prs:
            org = p.organization_name or "Independent / Personal"
            if org not in org_map:
                org_map[org] = {
                    "organization": org,
                    "total": 0,
                    "merged": 0,
                    "open": 0,
                    "closed_unmerged": 0
                }
            org_map[org]["total"] += 1
            if p.status == "MERGED":
                org_map[org]["merged"] += 1
            elif p.status == "OPEN":
                org_map[org]["open"] += 1
            elif p.status == "CLOSED_UNMERGED":
                org_map[org]["closed_unmerged"] += 1

        # Unique counts
        unique_repos = len(repo_map)
        unique_orgs = len([k for k in org_map.keys() if k != "Independent / Personal"])

        # 8. Daily creation timeline for the selected period
        timeline_buckets: Dict[str, Dict[str, int]] = {}
        for p in prs:
            dt = p.created_at_github
            if dt:
                day_str = dt.strftime("%Y-%m-%d")
                if day_str not in timeline_buckets:
                    timeline_buckets[day_str] = {"date": day_str, "created": 0, "merged": 0, "open": 0}
                timeline_buckets[day_str]["created"] += 1
                if p.status == "MERGED":
                    timeline_buckets[day_str]["merged"] += 1
                elif p.status == "OPEN":
                    timeline_buckets[day_str]["open"] += 1

        daily_timeline = sorted(timeline_buckets.values(), key=lambda x: x["date"])

        # Latest sync log details for coverage status
        latest_log = (
            self.db.query(SyncLog)
            .filter(SyncLog.student_id == student_id)
            .order_by(desc(SyncLog.started_at))
            .first()
        )

        sync_info = {
            "last_successful_sync": student.last_synced_at.isoformat() if student.last_synced_at else None,
            "last_attempted_sync": latest_log.started_at.isoformat() if latest_log else None,
            "status": latest_log.status if latest_log else "NEVER_SYNCED",
            "total_stored": total_stored_all_time,
            "new_prs": latest_log.new_pr_count if latest_log else 0,
            "updated_prs": latest_log.updated_pr_count if latest_log else 0,
            "is_complete": latest_log.is_complete if latest_log else True,
            "error_message": latest_log.error_message if latest_log else None
        }

        return {
            "student_id": student.id,
            "github_username": student.github_username,
            "display_name": student.display_name,
            "profile_url": student.profile_url,
            "is_active": student.is_active,
            "last_synced_at": student.last_synced_at.isoformat() if student.last_synced_at else None,
            "total_prs": total,
            "merged_prs": merged,
            "open_prs": open_count,
            "closed_unmerged_prs": closed_unmerged,
            "merge_percentage": pct,
            "unique_repositories": unique_repos,
            "unique_organizations": unique_orgs,
            "prs_merged_in_period": prs_merged_in_period,
            "prs_currently_open_overall": prs_currently_open_overall,
            "total_additions": additions,
            "total_deletions": deletions,
            "total_changed_files": changed_files,
            "filter_by": filter_by,
            "date_range": date_range,
            "repositories": sorted(repo_map.values(), key=lambda x: x["total"], reverse=True),
            "organizations": sorted(org_map.values(), key=lambda x: x["total"], reverse=True),
            "daily_timeline": daily_timeline,
            "sync_info": sync_info
        }
