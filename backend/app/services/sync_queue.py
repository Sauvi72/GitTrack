"""Shared queue operations for teacher requests and the scheduled worker."""
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Student, SyncJob


def enqueue_students(db: Session, *, cutoff=None, force_full=False, priority=0):
    """Lock candidates in a stable order and insert only missing work in one batch."""
    candidates = select(Student.id, Student.last_synced_at).where(Student.is_active.is_(True))
    if cutoff is not None:
        candidates = candidates.where((Student.last_synced_at.is_(None)) | (Student.last_synced_at < cutoff))
    candidates = candidates.where(~Student.sync_jobs.any(SyncJob.status.in_(["pending", "running"])))
    rows = db.execute(candidates.order_by(Student.id).with_for_update(skip_locked=True)).all()
    inserted = []
    if rows:
        # An interactive request may have committed while the candidate query was running.
        from sqlalchemy.dialects.postgresql import insert as pg_insert
        from sqlalchemy.dialects.sqlite import insert as sqlite_insert
        insert = pg_insert if db.get_bind().dialect.name == "postgresql" else sqlite_insert
        statement = insert(SyncJob).on_conflict_do_nothing().returning(SyncJob.id)
        inserted = db.scalars(statement, [
            {"student_id": sid, "job_type": "full_sync" if force_full or last is None else "incremental_sync",
             "priority": priority or (2 if last is None else 0), "status": "pending"}
            for sid, last in rows
        ]).all()
    db.commit()
    return len(inserted)


def enqueue_one(db: Session, student_id: int, full: bool) -> int:
    # Caller holds the student row lock or just inserted it.
    job = db.scalar(select(SyncJob).where(
        SyncJob.student_id == student_id, SyncJob.status.in_(["pending", "running"])
    ).order_by(SyncJob.id).with_for_update())
    if job is None:
        job = SyncJob(student_id=student_id, status="pending",
                      job_type="full_sync" if full else "incremental_sync", priority=10)
        db.add(job)
    elif job.status == "pending":
        job.priority = 10
        if full:
            job.job_type = "full_sync"
    db.flush()
    return job.id
