"""Refresh GitHub metadata in the scheduled worker only."""
import time
from datetime import timedelta

from sqlalchemy import func, or_
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert

from app.database.session import utcnow
from app.models import PullRequest as PR, RepositoryStats as Stats, Student
from app.services.github_client import GitHubApiError, GitHubAuthenticationError, GitHubRateLimitError


def refresh_repository_stats(db, client, deadline):
    """Use a dedicated worker session. Release its connection during network I/O."""
    repo = func.lower(PR.repository_full_name)
    owner = func.lower(PR.repository_owner)
    targets = (
        db.query(repo)
        .join(Student, PR.student_id == Student.id)
        .outerjoin(Stats, Stats.full_name == repo)
        .filter(Student.is_active.is_(True), PR.status == "MERGED",
                owner.notin_(("", "unknown", func.lower(Student.github_username))),
                or_(Stats.checked_at.is_(None), Stats.checked_at < utcnow() - timedelta(days=7)))
        .group_by(repo, Stats.checked_at)
        .order_by(Stats.checked_at.asc().nulls_first(), func.count(PR.id).desc(), repo)
        .limit(20).all()
    )
    db.commit()

    updates = []
    for (name,) in targets:
        if time.monotonic() + 5 >= deadline:
            break
        try:
            stars = client.repository_stars(name)
        except GitHubAuthenticationError:
            raise
        except GitHubRateLimitError:
            break
        except GitHubApiError as exc:
            if exc.status_code not in (301, 404, 410, 451):
                break  # Preserve the last known value on transient errors.
            stars = None
        updates.append(dict(full_name=name, stars=stars, checked_at=utcnow()))

    if updates:
        insert = pg_insert if db.get_bind().dialect.name == "postgresql" else sqlite_insert
        stmt = insert(Stats).values(updates)
        db.execute(stmt.on_conflict_do_update(
            index_elements=[Stats.full_name],
            set_={"stars": stmt.excluded.stars, "checked_at": stmt.excluded.checked_at},
        ))
        db.commit()
    return len(updates)
