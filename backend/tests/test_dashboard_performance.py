"""Guard the number of round trips, independent of the computer running CI."""
import datetime
from contextlib import contextmanager
from sqlalchemy import event

from app.models import Student, PullRequest
from app.services.analytics_service import AnalyticsService
from app.services.sync_service import SyncService
from app.services.github_client import GitHubClient
from app.services.pr_discovery import PRDiscoveryEngine


@contextmanager
def statements(db):
    seen = []

    def record(conn, cursor, statement, *args):
        seen.append(statement)

    engine = db.get_bind()
    event.listen(engine, "before_cursor_execute", record)
    try:
        yield seen
    finally:
        event.remove(engine, "before_cursor_execute", record)


def test_dashboard_constant_query_count_with_1000_students(client, db_session):
    db_session.add_all(Student(github_username=f"perf-{i}", profile_url="test") for i in range(1000))
    db_session.commit()
    endpoints = ("summary?compact=true", "leaderboard?limit=4", "activity?compact=true")
    with statements(db_session) as queries:
        summary, board, activity = [client.get("/api/dashboard/" + path).json() for path in endpoints]
    assert summary["total_students"] >= 1000
    assert len(board) == 4
    assert sum(day["created"] for day in activity["timeline"]) == summary["total_prs"]
    assert len(queries) <= 7  # includes three teacher lookups
    with statements(db_session) as queries:
        for path in endpoints:
            assert client.get("/api/dashboard/" + path).status_code == 200
    assert len(queries) == 3
    assert client.patch(f"/api/students/{board[0]['student_id']}", json={"is_active": False}).status_code == 200
    assert client.get("/api/dashboard/summary?compact=true").json()["total_students"] == summary["total_students"] - 1
    client.patch(f"/api/students/{board[0]['student_id']}", json={"is_active": True})
    db_session.query(Student).filter(Student.github_username.like("perf-%")).delete()
    db_session.commit()


def test_filtered_ranking_and_local_midnight(db_session):
    analytics = AnalyticsService(db_session)
    student = Student(github_username="old-history", profile_url="test")
    db_session.add(student)
    db_session.flush()
    for i, status in enumerate(["MERGED", "OPEN", "CLOSED_UNMERGED"]):
        db_session.add(PullRequest(
            github_id=543210 + i, github_node_id=f"old-node-{i}", student_id=student.id,
            repository_full_name="sample/project", repository_owner="sample", repository_name="project",
            pr_number=i, title="feature", html_url="test", state="closed", status=status,
            author_username=student.github_username,
            created_at_github=datetime.datetime(2011, 1, 1, 18, 29 + i),
        ))
    db_session.flush()
    options = dict(date_from="2011-01-02", date_to="2011-01-02", tz_name="Asia/Kolkata")
    with statements(db_session) as queries:
        rows = analytics.get_leaderboard(sort_by="total", **options)
    assert len(queries) == 1
    assert rows[0]["student_id"] == student.id
    assert rows[0]["total_prs"] == 2 and rows[0]["open_prs"] == 1
    assert rows[0]["merged_prs"] == 0 and rows[0]["closed_unmerged_prs"] == 1
    assert all(row["total_prs"] == 0 for row in rows[1:])
    assert analytics.get_activity_timeline(**options) == [
        {"date": "2011-01-02", "created": 2, "merged": 0, "closed_unmerged": 1}
    ]
    assert any(row["date"] == "2011-01" for row in analytics.get_activity_timeline())
    db_session.rollback()


def test_search_partitions_capped_range(monkeypatch):
    client = GitHubClient(token="fake")
    calls = []

    def search(query, **kwargs):
        calls.append(query)
        if len(calls) == 1:
            return {"total_count": 1001, "items": []}
        return {"total_count": 1, "items": [{"pull_request": {}, "number": len(calls)}]}

    monkeypatch.setattr(client, "search_pull_requests", search)
    items, complete = PRDiscoveryEngine(client).search_scope(
        "demo", date_from="2020-01-01", date_to="2020-01-02", date_field="updated"
    )
    assert complete and len(items) == 2
    assert calls[1].endswith("updated:2020-01-01..2020-01-01")
    assert calls[2].endswith("updated:2020-01-02..2020-01-02")


def test_partial_sync_preserves_watermark_and_detail_fields(db_session, monkeypatch):
    client = GitHubClient(token="fake")
    student = Student(github_username="partial-test", profile_url="test")
    db_session.add(student)
    db_session.flush()
    payload = dict(id=898901, node_id="summary-id", number=41, state="open", title="Title",
                   html_url="https://github.com/partial/project/pull/41",
                   created_at="2020-01-01T00:00:00Z", pull_request={}, additions=17)
    monkeypatch.setattr(client, "search_pull_requests", lambda **kwargs: {
        "total_count": 1, "items": [payload], "incomplete_results": "additions" not in payload
    })
    service = SyncService(db_session, client)
    assert service.sync_student(student.id)["status"] == "SUCCESS"
    last_success = student.last_synced_at
    del payload["additions"]
    assert service.sync_student(student.id)["status"] == "PARTIAL"
    assert student.last_synced_at == last_success
    assert db_session.query(PullRequest).filter_by(student_id=student.id).one().additions == 17
