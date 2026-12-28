import datetime
import logging
from threading import BoundedSemaphore
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, BackgroundTasks, status
from sqlalchemy.orm import Session
from sqlalchemy import desc, func

from app.database.session import get_db, SessionLocal, utcnow
from app.models.student import Student
from app.models.sync_log import SyncLog
from app.models.sync_job import SyncJob
from app.schemas.sync import SyncTriggerResponse, SyncLogResponse
from app.services.sync_service import SyncService, StudentAlreadySyncingError, _active_sync_locks, _lock_mutex
from app.services.scheduler import get_auto_sync_status
from app.services.sync_queue import enqueue_students, enqueue_one
from app.services.github_client import GitHubAuthenticationError, GitHubRateLimitError

logger = logging.getLogger("opentrack.api.sync")
router = APIRouter(tags=["Synchronization"])


# Leave capacity for web traffic. The scheduled worker picks up overflow or expired leases.
_interactive_workers = BoundedSemaphore(2)


def run_background_student_sync(job_id: int):
    if not _interactive_workers.acquire(blocking=False):
        return
    try:
        with SessionLocal() as db:
            now = utcnow()
            job = (db.query(SyncJob).filter(SyncJob.id == job_id, SyncJob.status == "pending",
                                           SyncJob.available_at <= now)
                   .with_for_update(skip_locked=True).first())
            if job is None:
                return
            student_id, full = job.student_id, job.job_type == "full_sync"
            lease = now + datetime.timedelta(minutes=15)
            job.status, job.locked_by, job.locked_until = "running", "api", lease
            job.attempts += 1
            db.commit()
            retry_at = None
            error = None
            try:
                result = SyncService(db).sync_student(student_id, force_full=full)
                state = "completed" if result["status"] == "SUCCESS" else "partial"
            except GitHubAuthenticationError as exc:
                db.rollback()
                state, error = "failed", exc.code
            except GitHubRateLimitError as exc:
                db.rollback()
                state, error = "pending", str(exc)
                retry_at = (datetime.datetime.fromtimestamp(exc.reset_time, datetime.timezone.utc).replace(tzinfo=None)
                            if exc.reset_time else utcnow() + datetime.timedelta(minutes=2))
            except Exception as exc:
                db.rollback()
                logger.exception("Interactive sync failed for student %d", student_id)
                state, error = "failed", str(exc)
            db.query(SyncJob).filter(
                SyncJob.id == job_id, SyncJob.locked_by == "api", SyncJob.locked_until == lease,
            ).update(dict(status=state, locked_by=None, locked_until=None, last_error=error,
                          completed_at=None if retry_at else utcnow(), available_at=retry_at or now),
                     synchronize_session=False)
            db.commit()
    finally:
        _interactive_workers.release()


@router.get("/sync-jobs/{job_id}")
def get_sync_job(job_id: int, db: Session = Depends(get_db)):
    job = db.get(SyncJob, job_id)
    if job is None:
        raise HTTPException(404, "Sync job not found.")
    result = {"id": job.id, "student_id": job.student_id, "status": job.status}
    # Never expose arbitrary worker exceptions or response bodies to the browser.
    if job.status == "failed" and job.last_error == GitHubAuthenticationError.code:
        result["detail"] = GitHubAuthenticationError.detail
    return result


@router.post("/students/{student_id}/sync", response_model=SyncTriggerResponse)
def sync_student(
    student_id: int,
    background_tasks: BackgroundTasks,
    force_full: bool = Query(False, description="Force full historical sync instead of incremental"),
    background: bool = Query(True, description="Queue and start an interactive sync"),
    db: Session = Depends(get_db)
):
    """Trigger PR discovery and detail collection for a single student."""
    student = db.query(Student).filter(Student.id == student_id).with_for_update().first()
    if not student:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Student not found.")

    if background:
        username = student.github_username
        job_id = enqueue_one(db, student_id, force_full or student.last_synced_at is None)
        db.commit()
        background_tasks.add_task(run_background_student_sync, job_id)
        return {
            "message": f"Synchronization queued for '{username}'.",
            "job_id": job_id,
            "student_id": student_id,
            "status": "QUEUED"
        }

    try:
        service = SyncService(db=db)
        result = service.sync_student(student_id, force_full=force_full)
        return {
            "message": f"Synchronization completed for '{student.github_username}'.",
            "student_id": student_id,
            "status": result["status"],
            "details": result
        }
    except StudentAlreadySyncingError as e:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(e))
    except GitHubAuthenticationError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=exc.detail) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail="Could not sync this student. Please try again.") from exc


@router.post("/sync-all")
def sync_all(
    force_full: bool = Query(False, description="Force full historical sync for all students"),
    background: bool = Query(True, description="Queue in persistent sync_jobs (default true for bulk)"),
    db: Session = Depends(get_db)
):
    """Queue synchronization for all active students in persistent sync_jobs."""
    if background:
        queued = enqueue_students(db, force_full=force_full, priority=5)
        return {
            "message": f"Queued {queued} active student(s) for batch synchronization.",
            "queued_count": queued,
            "status": "QUEUED",
        }

    service = SyncService(db=db)
    try:
        results = service.sync_all_active_students(force_full=force_full)
    except GitHubAuthenticationError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=exc.detail) from exc
    return {"message": "Bulk synchronization finished.", "results": results}


@router.get("/sync-logs", response_model=List[SyncLogResponse])
def get_sync_logs(
    student_id: Optional[int] = Query(None),
    status: Optional[str] = Query(None),
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db)
):
    """Retrieve audit history of synchronization runs."""
    query = db.query(SyncLog)
    if student_id:
        query = query.filter(SyncLog.student_id == student_id)
    if status:
        query = query.filter(SyncLog.status == status)

    return query.order_by(desc(SyncLog.started_at)).limit(limit).all()


@router.get("/sync-status")
def get_sync_status(db: Session = Depends(get_db)):
    """Check whether synchronization jobs are actively running."""
    with _lock_mutex:
        active_count = len(_active_sync_locks)
        active_ids = list(_active_sync_locks)

    last_log = db.query(SyncLog).order_by(desc(SyncLog.started_at)).first()
    counts = dict(db.query(SyncJob.status, func.count()).group_by(SyncJob.status).all())

    return {
        "is_syncing": active_count > 0 or counts.get("running", 0) > 0,
        "active_students_syncing": active_ids,
        "auto_sync": get_auto_sync_status(),
        "queue": {
            state: counts.get(state, 0) for state in ("pending", "running", "failed")
        },
        "last_sync": {
            "id": last_log.id,
            "status": last_log.status,
            "started_at": last_log.started_at.isoformat(),
            "finished_at": last_log.finished_at.isoformat() if last_log.finished_at else None,
            "new_prs": last_log.new_pr_count or 0,
            "updated_prs": last_log.updated_pr_count or 0,
            "is_complete": bool(last_log.is_complete) if last_log.is_complete is not None else True
        } if last_log else None
    }
