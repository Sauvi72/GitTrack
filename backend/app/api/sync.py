import datetime
import logging
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, BackgroundTasks, status
from sqlalchemy.orm import Session
from sqlalchemy import desc

from app.database.session import get_db, SessionLocal
from app.models.student import Student
from app.models.sync_log import SyncLog
from app.models.sync_job import SyncJob
from app.schemas.sync import SyncTriggerResponse, SyncLogResponse
from app.services.sync_service import SyncService, StudentAlreadySyncingError, _active_sync_locks, _lock_mutex
from app.services.scheduler import get_auto_sync_status

logger = logging.getLogger("opentrack.api.sync")
router = APIRouter(tags=["Synchronization"])


def run_background_student_sync(student_id: int, force_full: bool = False):
    """Worker task executed in background thread."""
    db = SessionLocal()
    try:
        service = SyncService(db=db)
        service.sync_student(student_id, force_full=force_full)
    except Exception as e:
        logger.error("Background sync failed for student %d: %s", student_id, e)
    finally:
        db.close()


def run_background_sync_all(force_full: bool = False):
    """Worker task for synchronizing all students in background."""
    db = SessionLocal()
    try:
        service = SyncService(db=db)
        service.sync_all_active_students(force_full=force_full)
    except Exception as e:
        logger.error("Background sync-all failed: %s", e)
    finally:
        db.close()


def enqueue_sync_job(
    db: Session,
    student_id: int,
    job_type: str = "incremental_sync",
    priority: int = 0,
) -> SyncJob:
    """Insert a pending SyncJob if no pending/running job already exists for this student & type."""
    existing = (
        db.query(SyncJob)
        .filter(
            SyncJob.student_id == student_id,
            SyncJob.job_type == job_type,
            SyncJob.status.in_(["pending", "running"]),
        )
        .first()
    )
    if existing:
        if priority > existing.priority and existing.status == "pending":
            existing.priority = priority
            db.commit()
            db.refresh(existing)
        return existing

    now_utc = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
    job = SyncJob(
        student_id=student_id,
        job_type=job_type,
        priority=priority,
        status="pending",
        available_at=now_utc,
        created_at=now_utc,
    )
    db.add(job)
    db.commit()
    db.refresh(job)
    return job


@router.post("/students/{student_id}/sync", response_model=SyncTriggerResponse)
def sync_student(
    student_id: int,
    force_full: bool = Query(False, description="Force full historical sync instead of incremental"),
    background: bool = Query(False, description="Queue in persistent sync_jobs for GitHub Actions"),
    db: Session = Depends(get_db)
):
    """Trigger PR discovery and detail collection for a single student."""
    student = db.query(Student).filter(Student.id == student_id).first()
    if not student:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Student not found.")

    if background:
        job_type = "full_sync" if (force_full or student.last_synced_at is None) else "manual_sync"
        enqueue_sync_job(db, student_id=student_id, job_type=job_type, priority=10)
        return {
            "message": f"Synchronization queued for '{student.github_username}'.",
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
    except Exception as e:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=f"Sync failed: {str(e)}")


@router.post("/sync-all")
def sync_all(
    force_full: bool = Query(False, description="Force full historical sync for all students"),
    background: bool = Query(True, description="Queue in persistent sync_jobs (default true for bulk)"),
    db: Session = Depends(get_db)
):
    """Queue synchronization for all active students in persistent sync_jobs."""
    if background:
        active_students = db.query(Student).filter(Student.is_active == True).all()
        queued = 0
        for s in active_students:
            jtype = "full_sync" if (force_full or s.last_synced_at is None) else "incremental_sync"
            enqueue_sync_job(db, student_id=s.id, job_type=jtype, priority=5)
            queued += 1
        return {
            "message": f"Queued {queued} active student(s) for batch synchronization.",
            "queued_count": queued,
            "status": "QUEUED",
        }

    service = SyncService(db=db)
    results = service.sync_all_active_students(force_full=force_full)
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
    pending_jobs = db.query(SyncJob).filter(SyncJob.status == "pending").count()
    running_jobs = db.query(SyncJob).filter(SyncJob.status == "running").count()
    failed_jobs = db.query(SyncJob).filter(SyncJob.status == "failed").count()

    return {
        "is_syncing": active_count > 0 or running_jobs > 0,
        "active_students_syncing": active_ids,
        "auto_sync": get_auto_sync_status(),
        "queue": {
            "pending": pending_jobs,
            "running": running_jobs,
            "failed": failed_jobs,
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
