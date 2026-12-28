from datetime import timedelta
from time import monotonic

import httpx
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.database.session import Base, utcnow
from app.models import PullRequest, Student, RepositoryStats
from app.services.github_client import GitHubClient, GitHubRateLimitError
from app.services.repository_stats import refresh_repository_stats


def test_public_repository_metadata(monkeypatch):
    client = GitHubClient(token="example")
    data = {"private": False, "full_name": "Example/Code", "stargazers_count": 1200}

    def get(self, method, url, **kwargs):
        assert method == "GET" and url.endswith("/repos/example/code")
        assert kwargs["timeout"] == 5
        return httpx.Response(200, json=data)

    monkeypatch.setattr(httpx.Client, "request", get)
    assert client.repository_stars("example/..") is None
    assert client.repository_stars("example/code") == 1200
    data["private"] = True
    assert client.repository_stars("example/code") is None


def test_refresh_is_bounded_cached_and_preserves_stats_when_rate_limited(monkeypatch):
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        student = Student(github_username="me", profile_url="test")
        for i, owner in enumerate(["Org", "ORG", "me", "pending"]):
            student.pull_requests.append(PullRequest(
                github_id=i, github_node_id=str(i), repository_owner=owner,
                repository_full_name=owner + "/code", repository_name="code", pr_number=i+1,
                title="Test", html_url="test", author_username="me", state="closed",
                status="OPEN" if owner == "pending" else "MERGED", created_at_github=utcnow(),
            ))
        db.add(student)
        db.commit()
        calls = []

        def lookup(name):
            assert not db.in_transaction()
            calls.append(name)
            if len(calls) == 2:
                raise GitHubRateLimitError("Limited")
            return len(calls) * 100

        client = GitHubClient(token="example")
        monkeypatch.setattr(client, "repository_stars", lookup)
        assert refresh_repository_stats(db, client, monotonic()) == 0
        assert refresh_repository_stats(db, client, monotonic()+30) == 1
        assert refresh_repository_stats(db, client, monotonic()+30) == 0
        assert calls == ["org/code"]
        db.get(RepositoryStats, "org/code").checked_at = utcnow() - timedelta(days=8)
        db.commit()
        assert refresh_repository_stats(db, client, monotonic()+30) == 0
        assert db.get(RepositoryStats, "org/code").stars == 100
        assert refresh_repository_stats(db, client, monotonic()+30) == 1
        assert db.get(RepositoryStats, "org/code").stars == 300
