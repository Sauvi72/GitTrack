import datetime
from sqlalchemy import (
    Column, Integer, String, Text, DateTime, ForeignKey, Index, UniqueConstraint
)
from sqlalchemy.orm import relationship
from app.database.session import Base


class SyncJob(Base):
    """
    Persistent queue for student synchronization jobs.
    Used by GitHub Actions batch sync runner (scripts/sync_batch.py).
    Prevents duplicate jobs, supports priority, and uses lease-based locking
    so interrupted runs auto-recover when locked_until expires.
    """
    __tablename__ = "sync_jobs"

    id = Column(Integer, primary_key=True, index=True)
    student_id = Column(Integer, ForeignKey("students.id", ondelete="CASCADE"), nullable=False, index=True)

    # Job type: "full_sync" (first ever) | "incremental_sync" | "manual_sync"
    job_type = Column(String(30), nullable=False, default="incremental_sync")

    # Priority: 0 = normal auto-schedule, 10 = manual teacher request
    priority = Column(Integer, nullable=False, default=0, index=True)

    # Status lifecycle: pending → running → completed | failed | partial
    status = Column(String(20), nullable=False, default="pending", index=True)

    # Retry tracking
    attempts = Column(Integer, nullable=False, default=0)
    last_error = Column(Text, nullable=True)

    # Scheduling
    available_at = Column(DateTime, nullable=False,
                          default=lambda: datetime.datetime.now(datetime.timezone.utc))
    locked_until = Column(DateTime, nullable=True)   # lease expiry; NULL = not claimed
    locked_by = Column(String(100), nullable=True)   # runner identity (e.g. "gha-run-12345")

    # Timestamps
    created_at = Column(DateTime, nullable=False,
                        default=lambda: datetime.datetime.now(datetime.timezone.utc))
    completed_at = Column(DateTime, nullable=True)

    # Relationships
    student = relationship("Student", back_populates="sync_jobs")

    __table_args__ = (
        # Only prevent duplicate active (pending/running) jobs; completed/failed history is allowed
        Index(
            "uq_sync_job_active",
            "student_id",
            "job_type",
            unique=True,
            postgresql_where=Column("status").in_(["pending", "running"]),
            sqlite_where=Column("status").in_(["pending", "running"]),
        ),
        Index("ix_sync_jobs_status_priority", "status", "priority", "available_at"),
    )

    def __repr__(self) -> str:
        return f"<SyncJob id={self.id} student={self.student_id} type={self.job_type} status={self.status}>"
