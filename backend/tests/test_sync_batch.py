import datetime
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from app.models.student import Student
from app.models.sync_job import SyncJob
from app.services.github_client import GitHubClient, GitHubRateLimitError
from app.services.sync_service import SyncService
from scripts.sync_batch import run_batch


def test_batch_sync_enqueue_claim_and_complete(db_session, monkeypatch):
    # Create 3 due students
    students = [
        Student(
            github_username=f"batch_sync_u{i}",
            profile_url=f"https://github.com/batch_sync_u{i}",
            is_active=True,
        )
        for i in range(3)
    ]
    db_session.add_all(students)
    db_session.commit()

    # Mock SyncService.sync_student so test is isolated from earlier DB PRs
    monkeypatch.setattr(
        SyncService,
        "sync_student",
        lambda self, student_id, force_full=False: {"status": "SUCCESS", "new_prs": 0, "updated_prs": 0},
    )

    # Run with batch_size=2 -> claims 2
    summary1 = run_batch(
        db=db_session,
        github_client=GitHubClient(token="fake"),
        batch_size=2,
        interval_minutes=240,
        max_runtime_seconds=60,
        runner_id="test-runner-1",
    )
    assert summary1["claimed"] == 2
    assert summary1["completed"] == 2

    # Second run picks up next batch without duplicates
    summary2 = run_batch(
        db=db_session,
        github_client=GitHubClient(token="fake"),
        batch_size=2,
        interval_minutes=240,
        max_runtime_seconds=60,
        runner_id="test-runner-2",
    )
    assert summary2["claimed"] >= 1
    assert summary2["completed"] == summary2["claimed"]


def test_batch_sync_reclaims_expired_leases_and_handles_rate_limit(db_session, monkeypatch):
    s = Student(
        github_username="rate_limit_user",
        profile_url="https://github.com/rate_limit_user",
        is_active=True,
    )
    db_session.add(s)
    db_session.commit()

    past = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None) - datetime.timedelta(minutes=30)
    stale_job = SyncJob(
        student_id=s.id,
        job_type="full_sync",
        priority=10,
        status="running",
        locked_by="crashed-runner",
        locked_until=past,
        available_at=past,
        created_at=past,
    )
    db_session.add(stale_job)
    db_session.commit()

    # Mock rate limit error
    def raise_rate_limit(self, *a, **kw):
        raise GitHubRateLimitError("Search rate limit exceeded", reset_time=int(datetime.datetime.now(datetime.timezone.utc).timestamp()) + 60)

    monkeypatch.setattr(GitHubClient, "search_pull_requests", raise_rate_limit)

    summary = run_batch(
        db=db_session,
        github_client=GitHubClient(token="fake"),
        batch_size=10,
        interval_minutes=240,
        max_runtime_seconds=60,
        runner_id="recovery-runner",
    )
    assert summary["reclaimed"] >= 1
    assert summary["rate_limited"] is True
    assert summary["deferred"] >= 1

    db_session.refresh(stale_job)
    assert stale_job.status == "pending"
    assert stale_job.locked_by is None


def test_batch_sync_allows_multiple_completed_jobs_for_same_student(db_session, monkeypatch):
    s = Student(
        github_username="repeat_sync_user",
        profile_url="https://github.com/repeat_sync_user",
        is_active=True,
    )
    db_session.add(s)
    db_session.commit()

    monkeypatch.setattr(
        SyncService,
        "sync_student",
        lambda self, student_id, force_full=False: {"status": "SUCCESS", "new_prs": 0, "updated_prs": 0},
    )

    old = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None) - datetime.timedelta(hours=10)
    j1 = SyncJob(student_id=s.id, job_type="incremental_sync", status="completed", available_at=old, created_at=old, completed_at=old)
    j2 = SyncJob(student_id=s.id, job_type="incremental_sync", priority=100, status="pending", available_at=old, created_at=old)
    db_session.add_all([j1, j2])
    db_session.commit()

    summary = run_batch(
        db=db_session,
        github_client=GitHubClient(token="fake"),
        batch_size=10,
        interval_minutes=240,
        max_runtime_seconds=60,
        runner_id="repeat-runner",
    )
    assert summary["failed"] == 0
    db_session.refresh(j2)
    assert j2.status == "completed"


def test_rejected_token_aborts_batch_and_releases_unstarted_jobs(db_session, monkeypatch):
    import pytest
    from app.services.github_client import GitHubAuthenticationError

    jobs = []
    for name in ("token-first", "token-second"):
        student = Student(github_username=name, profile_url=f"https://github.com/{name}")
        db_session.add(student)
        db_session.flush()
        jobs.append(SyncJob(student_id=student.id, priority=1000))
    db_session.add_all(jobs)
    db_session.commit()
    calls = []

    def reject(self, student_id, **kwargs):
        calls.append(student_id)
        raise GitHubAuthenticationError()

    monkeypatch.setattr(SyncService, "sync_student", reject)
    with pytest.raises(GitHubAuthenticationError):
        run_batch(db_session, GitHubClient(token="fake"), batch_size=2)
    for job in jobs:
        db_session.refresh(job)
        assert job.locked_by is None and job.locked_until is None
    assert calls == [jobs[0].student_id]
    assert jobs[0].status == "failed" and jobs[0].last_error == GitHubAuthenticationError.code
    assert jobs[1].status == "pending" and jobs[1].attempts == 0
    monkeypatch.setattr(SyncService, "sync_student", lambda *a, **kw: {"status": "SUCCESS"})
    assert run_batch(db_session, GitHubClient(token="replacement"), batch_size=1)["completed"] == 1
    db_session.refresh(jobs[1])
    assert jobs[1].status == "completed"
