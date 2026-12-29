import datetime
import json
from collections import deque

import httpx
import pytest
from pydantic import SecretStr

from app.api import assistant
from app.core.config import settings
from app.database.session import utcnow
from app.models import PullRequest, Student
from app.services.assistant import Plan, answer_report


@pytest.fixture(autouse=True)
def isolate(monkeypatch):
    monkeypatch.setattr(settings, "GROQ_API_KEY", SecretStr(""))
    monkeypatch.setattr(assistant, "_calls", deque())


@pytest.fixture
def sample(db_session):
    students = [Student(github_username=f"gt-bot-{i}", display_name="Private Name", profile_url="test",
                        last_synced_at=utcnow() if i != 2 else None, is_active=i != 3) for i in range(4)]
    db_session.add_all(students)
    db_session.flush()
    for i, status in enumerate(("MERGED", "OPEN", "CLOSED_UNMERGED", "MERGED")):
        s = students[3 if i == 3 else 0]
        db_session.add(PullRequest(
            github_id=8765400+i, github_node_id=f"bot-node-{i}", student_id=s.id,
            repository_full_name="org/bot", repository_owner="org", repository_name="bot",
            pr_number=i+1, title="Sensitive title", html_url="test", state="open" if i == 1 else "closed",
            status=status, author_username=s.github_username,
            created_at_github=utcnow() - datetime.timedelta(days=10 if i == 2 else 1),
        ))
    db_session.commit()
    yield students
    for student in students:
        db_session.delete(student)
    db_session.commit()


def test_auth_and_validation(anonymous_client):
    response = anonymous_client.post("/api/assistant", json={"question": "Summarize the last 7 days"})
    assert response.status_code == 401


def test_quick_questions_without_key(client, sample):
    def ask(text):
        return client.post("/api/assistant", json={"question": text, "student_id": sample[0].id})
    assert ask("   ").status_code == 422
    assert ask("a" * 501).status_code == 422
    assert ask("Custom analytics").status_code == 503
    assert ask("Summarize the last 7 days").json()["source"] == "GitTrack"
    result = ask("Summarize this student").json()
    assert "3 created · 1 merged · 1 open · 1 closed unmerged" in result["rows"][0]["value"]
    assert ask("Show this student’s top repositories").json()["rows"] == [{"label": "org/bot", "value": "3 PRs"}]


def test_reports(db_session, sample):
    def report(kind, metric="total", names=("@gt-bot-0", "@gt-bot-1", "@gt-bot-2")):
        plan = Plan(report=kind, metric=metric, period="7d", students=names, limit=500, guidance="")
        return answer_report(db=db_session, plan=plan, student_id=None)["rows"]
    assert report("improving")[0]["value"] == "+1 PR"
    assert report("ranking", "merge_rate")[0]["value"] == "50.0% of 2 PRs"
    assert [row["student_id"] for row in report("inactive")] == [sample[1].id]
    assert report("sync")[0]["value"] == "Never synced"
    assert report("summary", names=("Private Name",)) == []
    assert report("summary", names=("@gt-bot-3",)) == []


def test_custom_comparison_only_sends_question_text(client, sample, monkeypatch, db_session):
    monkeypatch.setattr(settings, "GROQ_API_KEY", SecretStr("fake-key"))
    calls = []

    async def post(self, url, headers, json):
        assert url == "https://api.groq.com/openai/v1/chat/completions"
        assert headers["Authorization"] == "Bearer fake-key"
        assert not db_session.in_transaction()
        calls.append(json)
        plan = Plan(report="summary", period="7d", metric="total", students=("gt-bot-0", "gt-bot-1"),
                    limit=2, guidance="Invented numbers must never override analytics")
        return httpx.Response(200, request=httpx.Request("POST", url), json={
            "choices": [{"message": {"content": plan.model_dump_json()}}]
        })

    monkeypatch.setattr(httpx.AsyncClient, "post", post)
    result = client.post("/api/assistant", json={"question": "How did @gt-bot-0 and @gt-bot-1 compare in that period?",
                                                "previous": "Summarize the last 7 days"})
    assert result.status_code == 200
    assert len(calls) == 1 and calls[0]["model"] == "openai/gpt-oss-120b"
    assert calls[0]["response_format"]["json_schema"]["strict"]
    for private in ("fake-key", "gt-bot-2", "Private Name", "Sensitive title", "test_teacher@"):
        assert private not in json.dumps(calls)
    assert result.json()["source"] == "custom"
    assert result.json()["comparison"]["students"][0]["score"] == 2.1
    assert len(result.json()["rows"]) == 2
    assert "2 created" in result.json()["rows"][0]["value"]
    assert "Invented" not in result.text


@pytest.mark.parametrize("status, expected", [(401, 502), (429, 429), (500, 502), (200, 502)])
def test_groq_errors_and_invalid_plans_are_safe(client, monkeypatch, status, expected):
    monkeypatch.setattr(settings, "GROQ_API_KEY", SecretStr("fake-key"))

    async def post(self, url, **kwargs):
        return httpx.Response(status, request=httpx.Request("POST", url), json={
            "choices": [{"message": {"content": '{"report":"delete","sql":"private-value"}'}}]
        })

    monkeypatch.setattr(httpx.AsyncClient, "post", post)
    result = client.post("/api/assistant", json={"question": "Unrecognized request"})
    assert result.status_code == expected
    assert "private-value" not in result.text
    assert client.get("/api/auth/me").status_code == 200


def test_quota_protects_groq_but_leaves_reports_available(client, monkeypatch):
    monkeypatch.setattr(settings, "GROQ_API_KEY", SecretStr("fake-key"))
    assistant._calls.extend([assistant.monotonic()] * 10)
    assert client.post("/api/assistant", json={"question": "Who is first?"}).status_code == 429
    assert client.post("/api/assistant", json={"question": "Summarize the last 7 days"}).status_code == 200


def test_comparison_matches_names_and_preserves_order_without_a_key(client, db_session, sample):
    sample[0].display_name = "Sam Taylor"
    sample[1].display_name = "Alex"
    prs = db_session.query(PullRequest).filter_by(student_id=sample[0].id).order_by(PullRequest.id).all()
    prs[0].repository_owner = "MeShErY"
    prs[1].repository_owner = "meshery"
    db_session.commit()
    res = client.post("/api/assistant", json={
        "question": "Alex vs sam taylor compare their last 1 week performance",
    })
    assert res.status_code == 200
    report = res.json()["comparison"]
    a, b = report["students"]
    assert a["id"] == sample[1].id and b["id"] == sample[0].id
    assert a["score"] is None and a["merge_rate"] is None
    assert (b["total"], b["merged"], b["open"], b["closed"], b["merge_rate"]) == (2, 1, 1, 0, 50)
    assert b["score"] == 2.2 and b["owners"] == 1
    assert b["points"] == {"acceptance": 2, "volume": 0.1, "reach": 0.1}
    assert [p["number"] for p in b["examples"]] == [1]
    assert report["owner_count"] == 1
    owner = report["owners"][0]
    assert owner["activity"][str(b["id"])]["total"] == 2
    assert sorted(owner["programs"]["gsoc"]) == ["2025", "2026"]
    assert len(owner["programs"]["lfx"]) == 15
    assert "outreachy" not in owner["programs"]


def test_comparison_excludes_personal_work_from_score_and_unverified_history(client, db_session, sample):
    prs = db_session.query(PullRequest).filter_by(student_id=sample[0].id).order_by(PullRequest.id).all()
    prs[0].repository_owner = sample[0].github_username.upper()
    prs[1].repository_owner = "unmatched-owner"
    db_session.commit()
    result = client.post("/api/assistant", json={"question": "@gt-bot-0 vs @gt-bot-2"}).json()["comparison"]
    first, second = result["students"]
    assert first["total"] == 3 and first["merged"] == 1 and first["external_merged"] == 0
    assert first["score"] == 0 and second["score"] is None and second["synced_at"] is None
    assert [p["number"] for p in first["examples"]] == [3]
    assert result["owner_count"] == 2
    assert all(owner["programs"] == {} for owner in result["owners"])
    for question in ("@gt-bot-0 vs @gt-bot-0", "@gt-bot-0 vs @gt-bot-3", "Private Name vs @gt-bot-2"):
        assert "comparison" not in client.post("/api/assistant", json={"question": question}).json()


def test_comparison_scoring_and_archive():
    from app.services.comparison import _program_years, _programs, _reach_level
    assert _program_years(_programs()["meshery"]) == 5
    assert _program_years({"gsoc": {"2022": ""}, "lfx": {"2022 Term 1": "", "2022 Term 2": ""}}) == 1
    assert [_reach_level(0, n) for n in (None, 99, 100, 500, 1000, 5000, 10000)] == [0, 0, 1, 2, 3, 4, 5]
    assert _reach_level(2, 1000) == 3
    assert _reach_level(5, 10000) == 5
    assert len(_programs()["apache"]["outreachy"]) == 2
    assert len(_programs()["sugarlabs"]["gsoc"]) == 5


def test_established_project_merges_can_outweigh_higher_volume(client, db_session, sample):
    # Two students with the same external acceptance and volume scoring rules.
    db_session.query(PullRequest).filter(PullRequest.student_id.in_([s.id for s in sample])).delete()
    for student, owner, merged, closed, opened in [
        (sample[0], "SugarLabs", 21, 5, 5), (sample[1], "unlisted", 29, 2, 0)
    ]:
        for i, status in enumerate(["MERGED"] * merged + ["CLOSED_UNMERGED"] * closed + ["OPEN"] * opened):
            uid = student.id * 1000 + i
            db_session.add(PullRequest(
                student_id=student.id, github_id=9000000 + uid, github_node_id=f"reach-{uid}",
                repository_full_name=f"{owner}/demo", repository_name="demo", repository_owner=owner,
                title="Test", pr_number=i+1, html_url="test", status=status, author_username=student.github_username,
                state="open" if status == "OPEN" else "closed", created_at_github=utcnow(),
            ))
    db_session.commit()
    report = client.post("/api/assistant", json={"question": "@gt-bot-0 vs @gt-bot-1"}).json()["comparison"]
    a, b = report["students"]
    assert a["score"] == 4.62 and b["score"] == 2.87
    assert a["points"] == {"acceptance": 1.62, "volume": 1, "reach": 2}
    assert b["points"]["reach"] == 0 and b["missing_stars"] == 1
    sugar = next(owner for owner in report["owners"] if owner["name"] == "SugarLabs")
    assert sugar["program_years"] == 5
    assert sugar["activity"][str(a["id"])]["credits"][0]["credited"] == 20


def test_stars_only_apply_to_merges_in_that_repository(client, db_session, sample):
    from app.models import RepositoryStats
    stats = RepositoryStats(full_name="org/popular", stars=5000, checked_at=utcnow())
    db_session.add(stats)
    pr = db_session.query(PullRequest).filter_by(student_id=sample[0].id, status="MERGED").one()
    pr.repository_full_name = "Org/Popular"
    db_session.commit()
    report = client.post("/api/assistant", json={"question": "@gt-bot-0 vs @gt-bot-1"}).json()["comparison"]
    db_session.delete(stats)
    db_session.commit()
    a = report["students"][0]
    assert a["score"] == 1.18 and a["owners"] == 1 and a["repositories"] == 2
    assert a["missing_stars"] == 0
    activity = report["owners"][0]["activity"][str(a["id"])]
    assert activity["total"] == 3
    assert activity["credits"] == [{"repo": "org/popular", "stars": 5000, "credited": 1, "points": 0.08}]


def test_highest_reach_merges_take_priority_even_when_other_repos_have_more_merges():
    from app.services.comparison import _score
    student = {"external_merged": 34, "external_closed": 2}
    other, established = {"credits": []}, {"credits": []}
    _score(student, [(1, "a/code", 29, 100, other), (5, "b/code", 5, None, established)])
    assert established["credits"][0]["points"] == 0.5
    assert other["credits"][0]["credited"] == 15
    assert student["points"]["reach"] == 0.8
    assert student["score"] == 3.69


def test_short_first_name_comparison(client, db_session, sample):
    sample[0].display_name = "Sam Taylor"
    sample[1].display_name = "Alex"
    sample[2].display_name = "Samuel Alex"
    sample[3].display_name = "Sam Gomez"  # inactive
    db_session.commit()
    for question in ("sam vs alex compare", "Sam vs Alex", "COMPARE SAM AND ALEX?",
                     "Sam   VS.   Alex   COMPARE!", "Compare Sam with Alex",
                     "Sam Taylor versus Alex compare", "sam vs alex compare last 7 days"):
        res = client.post("/api/assistant", json={"question": question}).json()
        assert res["source"] == "GitTrack"
        assert [p["id"] for p in res["comparison"]["students"]] == [sample[0].id, sample[1].id]
        assert res["answer"].endswith("last 7 days" if "7 days" in question else "all time")
    for q in ("Sa vs Alex", "@sam vs Alex", "Taylor vs Alex", "S_m vs Alex"):
        res = client.post("/api/assistant", json={"question": q}).json()
        assert "comparison" not in res and "No active student" in res["answer"]


def test_ambiguous_choices_preserve_student_and_period(client, db_session, sample):
    sample[0].display_name = "Sam Taylor"
    sample[1].display_name = "Alex"
    sample[2].display_name = "Sam Lee"
    db_session.commit()
    result = client.post("/api/assistant", json={"question": "alex vs sam last 7 days"}).json()
    assert "comparison" not in result
    assert [c["username"] for c in result["choices"]] == ["gt-bot-0", "gt-bot-2"]
    assert result["choices"][1]["label"] == "Sam Lee"
    chosen = client.post("/api/assistant", json={"question": result["choices"][1]["question"]}).json()
    assert chosen["source"] == "GitTrack"
    assert chosen["answer"].endswith("last 7 days")
    assert [p["id"] for p in chosen["comparison"]["students"]] == [sample[1].id, sample[2].id]


@pytest.mark.parametrize("name, question", [
    ("Rishav Raj", "rishav raj today pr"),
    ("A Raj", "A Raj today PRs"),
    ("Asha Devi Rao", "How many pull requests did Asha Devi Rao create today?"),
    ("Sam Lee", "TODAY'S PRs for   SAM  LEE"),
    ("Ana-Maria O'Neil", "Ana-Maria O'Neil’s PRs today"),
    ("Jess Wong", "jess today prs"),
    ("Display Name", "@gt-bot-0 today pr"),
    ("Other Student", "gt-bot-0 PRs today"),
])
def test_student_daily_questions_without_key(client, db_session, sample, name, question):
    from app.services.analytics_service import get_timezone_bounds
    sample[0].display_name = name
    sample[1].display_name = "Raj"
    start, end = get_timezone_bounds("today")
    prs = db_session.query(PullRequest).filter_by(student_id=sample[0].id).order_by(PullRequest.id).all()
    prs[0].created_at_github = start
    prs[1].created_at_github = start - datetime.timedelta(microseconds=1)
    prs[2].created_at_github = end
    db_session.commit()
    result = client.post("/api/assistant", json={"question": question})
    assert result.status_code == 200
    data = result.json()
    assert data["source"] == "GitTrack" and "today" in data["answer"]
    assert [row["student_id"] for row in data["rows"]] == [sample[0].id]
    assert "2 created · 1 merged · 0 open · 1 closed unmerged" in data["rows"][0]["value"]


def test_single_shared_name_retries_with_exact_filters(client, sample, db_session):
    sample[0].display_name = "Sam Lee"
    sample[1].display_name = "Sam Rao"
    sample[2].display_name = "Samuel"
    sample[3].display_name = "Sam Chan"
    db_session.commit()
    result = client.post("/api/assistant", json={"question": "List Sam’s open PRs last 7 days"}).json()
    assert [c["label"] for c in result["choices"]] == ["Sam Lee", "Sam Rao"]
    retry = client.post("/api/assistant", json={"question": result["choices"][0]["question"]}).json()
    assert "last 7 days" in retry["answer"]
    assert [row["number"] for row in retry["rows"]] == [2]
    for name in ["Sam Chan", "@gt-bot-3", "@sam", "Sa", "Missing Name"]:
        data = client.post("/api/assistant", json={"question": name + " today pr"}).json()
        assert not data["rows"] and "No active student" in data["answer"]


@pytest.mark.parametrize("extracted", [("rao",), ("asha", "rao"), ("asha",), ()])
def test_custom_question_recovers_full_name(client, db_session, sample, monkeypatch, extracted):
    sample[0].display_name = "Asha Rao"
    sample[1].display_name = "Rao"
    sample[2].display_name = "Asha Kumar"
    db_session.commit()

    async def interpret(request):
        return Plan(students=extracted, period="7d", report="summary", metric="total", guidance="", limit=5)
    monkeypatch.setattr(assistant, "interpret", interpret)
    data = client.post("/api/assistant", json={
        "question": "Can you walk me through how Asha Rao did over the past seven days?"
    }).json()
    assert data["source"] == "custom"
    assert [r["student_id"] for r in data["rows"]] == [sample[0].id]


def test_platform_reports_without_key(client, sample, db_session):
    from app.services.analytics_service import get_timezone_bounds
    sample[0].display_name = "Asha Rao"
    sample[1].display_name = "Ben Chen"
    merged = db_session.query(PullRequest).filter_by(student_id=sample[0].id, status="MERGED").one()
    today = get_timezone_bounds("today")[0]
    merged.created_at_github = today - datetime.timedelta(minutes=1)
    merged.merged_at = today
    merged.commits, merged.additions = 4, 25
    db_session.commit()

    def ask(question, **context):
        result = client.post("/api/assistant", json={"question": question, **context})
        assert result.status_code == 200
        return result.json()

    assert "0 created" in ask("Asha Rao today pr")["rows"][0]["value"]
    assert "1 merged" in ask("And yesterday?", previous="Asha Rao today pr")["rows"][0]["value"]
    assert "0 created" in ask("What about Ben?", previous="Asha Rao today pr")["rows"][0]["value"]
    assert "0 created" in ask("today prs", student_id=sample[1].id)["rows"][0]["value"]
    assert "3 active students" in ask("How many students are there?")["answer"]
    assert ask("Top 3 students by merged PRs last 7 days")["rows"][0]["label"] == "@gt-bot-0"
    assert ask("Top organizations all time")["rows"][0]["label"] == "org"
    assert ask("Asha's top repos")["rows"] == [{"label": "org/bot", "value": "3 PRs"}]
    assert ask("How many commits did Asha Rao make?")["rows"][0]["value"] == "4"
    assert "UTC" in ask("When was Ben last synced?")["rows"][0]["value"]
    assert "Sync Now" in ask("How do I sync a student?")["answer"]
    assert "2.10 / 5" in ask("Asha contribution score last 7 days")["answer"]
    assert [r["number"] for r in ask("Which PRs were merged today?")["rows"]] == [1]
    assert [r["number"] for r in ask("List open PRs in Org/Bot")["rows"]] == [2]
    assert [r["number"] for r in ask("List Asha Rao open PRs in org")["rows"]] == [2]
    assert not ask("List PRs in other/repo")["rows"]
    assert "3 PRs created" in ask("List PRs in org/bot")["answer"]
    assert "Never synced" in ask("@gt-bot-2 PRs today")["rows"][0]["value"]
