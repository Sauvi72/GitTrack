import pytest
from app.services.scheduler import get_auto_sync_status


def test_auto_sync_disabled_on_render():
    """Verify Render in-process auto-sync is disabled by default (handled by GitHub Actions)."""
    status = get_auto_sync_status()
    assert status["enabled"] is False
    assert status["is_running"] is False


def test_sync_status_endpoint_returns_queue_and_auto_sync_metadata(client):
    """Verify /api/sync-status exposes auto-sync and persistent queue metadata."""
    res = client.get("/api/sync-status")
    assert res.status_code == 200
    data = res.json()
    assert "auto_sync" in data
    assert data["auto_sync"]["enabled"] is False
    assert "queue" in data
    assert set(data["queue"].keys()) == {"pending", "running", "failed"}


def test_sync_all_enqueues_jobs_without_duplicates(client, db_session):
    """Verify /api/sync-all queues active students into sync_jobs without duplicates."""
    from app.models.student import Student
    from app.models.sync_job import SyncJob

    s = Student(
        github_username="queue_test_user",
        profile_url="https://github.com/queue_test_user",
        is_active=True,
    )
    db_session.add(s)
    db_session.commit()

    res1 = client.post("/api/sync-all")
    assert res1.status_code == 200
    assert res1.json()["status"] == "QUEUED"

    # Calling again should not create duplicate pending jobs
    res2 = client.post("/api/sync-all")
    assert res2.status_code == 200
    jobs = db_session.query(SyncJob).filter(SyncJob.student_id == s.id, SyncJob.status == "pending").all()
    assert len(jobs) == 1
