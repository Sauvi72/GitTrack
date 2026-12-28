import datetime

import httpx
import pytest

from app.models.student import Student
from app.models.sync_log import SyncLog
from app.services.github_client import GitHubAuthenticationError, GitHubClient


def test_bad_credentials_fail_once_without_exposing_response(monkeypatch):
    calls = []

    def reject(self, method, url, headers, params, timeout):
        assert timeout == 30
        calls.append(headers["Authorization"])
        return httpx.Response(401, json={"message": "Bad credentials", "debug": "private-data"})

    monkeypatch.setattr(httpx.Client, "request", reject)
    with pytest.raises(GitHubAuthenticationError) as error:
        GitHubClient(token="  Bearer example-token\n").get_user("example")
    assert calls == ["Bearer example-token"]
    assert error.value.status_code == 401
    assert "private-data" not in str(error.value)
    assert "example-token" not in str(error.value)


def test_token_failure_preserves_session_and_last_sync(client, db_session, monkeypatch):
    last = datetime.datetime(2026, 1, 2)
    student = Student(github_username="sync-token-test", profile_url="https://github.com/sync-token-test",
                      last_synced_at=last)
    db_session.add(student)
    db_session.commit()
    path = f"/api/students/{student.id}/sync"

    def reject(*args, **kwargs):
        raise GitHubAuthenticationError()

    monkeypatch.setattr(GitHubClient, "search_pull_requests", reject)
    direct = client.post(path + "?background=false")
    assert direct.status_code == 502
    assert direct.json()["detail"] == GitHubAuthenticationError.detail

    # A rejection during detail retrieval must also abort instead of saving partial results.
    monkeypatch.setattr(GitHubClient, "search_pull_requests", lambda *a, **kw: {
        "total_count": 1,
        "items": [{"number": 1, "pull_request": {}, "repository_url": "https://api.github.com/repos/org/project"}],
    })
    monkeypatch.setattr(GitHubClient, "get_pull_request_details", reject)
    job_id = client.post(path).json()["job_id"]
    job = client.get(f"/api/sync-jobs/{job_id}").json()
    assert job["status"] == "failed"
    assert job["detail"] == GitHubAuthenticationError.detail
    assert "last_error" not in job
    db_session.refresh(student)
    assert student.last_synced_at == last
    logs = db_session.query(SyncLog).filter_by(student_id=student.id).all()
    assert len(logs) == 2
    assert all(log.status == "FAILED" and not log.is_complete for log in logs)
    assert client.get("/api/auth/me").status_code == 200
