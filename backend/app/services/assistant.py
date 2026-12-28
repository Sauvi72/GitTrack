"""Bounded, read-only reports. Only these SQLAlchemy expressions can be selected by the model."""
import datetime
import re
from typing import Literal

from pydantic import BaseModel, ConfigDict
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.database.session import utcnow
from app.models.pull_request import PullRequest as PR
from app.models.student import Student
from app.services.analytics_service import get_timezone_bounds
from app.services.dashboard_cache import cached_dashboard
from app.services.comparison import comparison


class Plan(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)
    report: Literal["summary", "ranking", "inactive", "improving", "repositories", "sync", "help", "unsupported"]
    period: Literal["today", "7d", "14d", "30d", "90d", "this_week", "this_month", "this_year", "all"]
    metric: Literal["total", "merged", "open", "closed", "merge_rate", "closed_rate"]
    students: tuple[str, ...]
    limit: int
    guidance: str


def shortcut(question: str) -> Plan | None:
    # Recognize direct comparisons without a model round trip, even when the quota is exhausted.
    text = " ".join(question.split()).rstrip("?.!")
    text = re.sub(r"\s+compare$", "", text, flags=re.I)
    if re.match(r"compare\s+", text, re.I):
        text = re.sub(r"\s+(?:and|with|to)\s+", " vs ", text, count=1, flags=re.I)
    match = re.fullmatch(
        r"(?:compare\s+)?(@?[\w.'’-]+(?:\s+[\w.'’-]+){0,3}?)\s+(?:vs\.?|versus)\s+"
        r"(@?[\w.'’-]+(?:\s+[\w.'’-]+){0,3}?)(?:\s+compare(?: their)?)?"
        r"(?:\s+(?:in |for )?(?:the )?(last (?:1 week|week|7 days|14 days|30 days|90 days)"
        r"|this week|this month|this year|all time|today))?(?:\s+performance)?",
        text, re.I,
    )
    if match:
        left, right, period = match.groups()
        period = {"last 1 week": "7d", "last week": "7d", "last 7 days": "7d",
                  "last 14 days": "14d", "last 30 days": "30d", "last 90 days": "90d",
                  "this week": "this_week", "this month": "this_month", "this year": "this_year",
                  "today": "today", "all time": "all"}[(period or "all time").lower()]
        return Plan(report="summary", period=period, metric="total", students=(left, right), limit=2, guidance="")
    presets = {
        "summarize the last 7 days": ("summary", "7d", ()),
        "who has the most merged prs this month": ("ranking", "this_month", ()),
        "who opened no prs in 14 days": ("inactive", "14d", ()),
        "who improved most in 7 days": ("improving", "7d", ()),
        "summarize this student": ("summary", "all", ("$current",)),
        "show this student’s top repositories": ("repositories", "all", ("$current",)),
    }
    match = presets.get(question.casefold().rstrip("?.!"))
    if match:
        report, period, students = match
        return Plan(report=report, period=period, metric="merged", students=students, limit=5, guidance="")
    return None


_PERIODS = {"today": "today", "7d": "last 7 days", "14d": "last 14 days", "30d": "last 30 days",
            "90d": "last 90 days", "this_week": "this week", "this_month": "this month",
            "this_year": "this year", "all": "all time"}
_METRICS = {"total": "PRs created", "merged": "merged PRs", "open": "open PRs",
            "closed": "closed unmerged PRs", "merge_rate": "merge rate", "closed_rate": "closed unmerged rate"}


def _resolve(db, plan, current):
    """A bare first name must be unique. Explicit @handles only match usernames."""
    names = plan.students
    if len(names) > 4:
        return {"answer": "Compare up to four students at a time.", "rows": []}
    ids = []
    for index, name in enumerate(names):
        if name == "$current":
            if not current:
                return {"answer": "Open a student profile or enter their name.", "rows": []}
            ids.append(current)
            continue
        name = " ".join(name.split())
        target = name.removeprefix("@").lower()
        if not target or len(target) > 150:
            return {"answer": "Enter a name or GitHub username for each student.", "rows": []}
        login = func.lower(Student.github_username)
        display = func.lower(func.trim(Student.display_name))
        condition = login == target
        if not name.startswith("@"):
            # Match complete leading words only. "Sam" must never silently select "Samuel".
            condition = or_(condition, display == target, display.startswith(target + " ", autoescape=True))
        matches = (db.query(Student.id, Student.github_username, Student.display_name)
                   .filter(Student.is_active.is_(True), condition)
                   .order_by(login).limit(7).all())
        if not matches:
            return {"answer": f'No active student matches “{name}”. Check the spelling or try their @username.',
                    "rows": []}
        if len(matches) > 1:
            result = {"answer": f'Which “{name}” do you mean? Use their @username.', "rows": []}
            if plan.report == "summary" and len(names) == 2 and "$current" not in names:
                choices = []
                for student in matches[:6]:
                    pair = list(names)
                    pair[index] = "@" + student.github_username
                    choices.append({"label": student.display_name or student.github_username,
                                    "username": student.github_username,
                                    "question": f"{pair[0]} vs {pair[1]} {_PERIODS[plan.period]}"})
                result["choices"] = choices
                result["answer"] = f'Which “{name}” do you mean?'
                if len(matches) > 6:
                    result["answer"] += " Showing six matches. Enter a full name to narrow the list."
            return result
        ids.append(matches[0].id)
    if len(set(ids)) != len(ids):
        return {"answer": "Those names match the same student. Choose two different students.", "rows": []}
    return ids


def _row(student, value):
    return {"label": "@" + student.github_username, "value": value, "student_id": student.id}


def _sync_time(student):
    return student.last_synced_at.strftime("%d %b %Y, %H:%M UTC") if student.last_synced_at else "Never synced"


def _summary(row):
    rate = f" · {100 * row.merged / row.total:.1f}% merge rate" if row.total else ""
    return f"{row.total} created · {row.merged} merged · {row.opened} open · {row.closed} closed unmerged{rate}"


def _prs(n):
    return f"{n} PR" if n == 1 else f"{n} PRs"


@cached_dashboard
def answer_report(*, db: Session, plan: Plan, student_id: int | None):
    limit = min(20, max(1, plan.limit))
    ids = _resolve(db, plan, student_id)
    if isinstance(ids, dict):
        return ids

    students = db.query(Student.id, Student.github_username, Student.display_name, Student.last_synced_at).filter(Student.is_active.is_(True))
    if ids:
        students = students.filter(Student.id.in_(ids))
    if plan.report == "sync":
        rows = students.order_by(Student.last_synced_at.asc().nulls_first(), Student.id).limit(limit).all()
        return {"answer": "Last successful sync, oldest first." if rows else "No matching active students.",
                "rows": [_row(s, _sync_time(s)) for s in rows]}

    period = plan.period
    if plan.report == "improving" and period == "all":
        period = "7d"
    start, end = get_timezone_bounds(period)
    if period == "14d":
        end = utcnow()
        start = end - datetime.timedelta(days=14)
    window = _PERIODS[period]
    created = PR.created_at_github
    base = db.query(PR.student_id)
    if ids:
        base = base.filter(PR.student_id.in_(ids))
    if plan.report == "improving":
        end = min(end, utcnow())
        base = base.filter(created >= start - (end - start), created <= end)
        gain = func.count().filter(created >= start) - func.count().filter(created < start)
        change = base.add_columns(gain.label("gain")).group_by(PR.student_id).subquery()
        rows = (students.join(change, change.c.student_id == Student.id).add_columns(change.c.gain)
                .filter(change.c.gain > 0).order_by(change.c.gain.desc(), Student.id).limit(limit).all())
        return {"answer": f"Increase in PRs created · {window} vs the preceding equal period."
                if rows else f"No increase in recorded PRs for {window}.",
                "rows": [_row(s, f"+{_prs(s.gain)}") for s in rows]}
    if start:
        base = base.filter(created >= start, created <= end)
    if len(ids) >= 2 and plan.report == "summary":
        return comparison(students, base, ids, window)
    if plan.report == "repositories":
        repos = (base.with_entities(PR.repository_full_name, func.count().label("n"))
                 .join(Student, Student.id == PR.student_id).filter(Student.is_active.is_(True))
                 .group_by(PR.repository_full_name).order_by(func.count().desc(), PR.repository_full_name)
                 .limit(limit).all())
        return {"answer": f"Repositories by PRs created · {window}." if repos else f"No recorded PRs · {window}.",
                "rows": [{"label": repo, "value": _prs(n)} for repo, n in repos]}

    counts = base.add_columns(
        func.count().label("total"), func.count().filter(PR.status == "MERGED").label("merged"),
        func.count().filter(PR.status == "OPEN").label("opened"),
        func.count().filter(PR.status == "CLOSED_UNMERGED").label("closed"),
    ).group_by(PR.student_id).subquery()
    joined = students.outerjoin(counts, counts.c.student_id == Student.id)
    total, merged, opened, closed = [func.coalesce(col, 0) for col in
                                     (counts.c.total, counts.c.merged, counts.c.opened, counts.c.closed)]
    if plan.report == "inactive":
        # A missing sync is not evidence of inactivity.
        missing = func.count().filter(Student.last_synced_at.is_(None))
        n, unknown = joined.filter(total == 0).with_entities(func.count(Student.id), missing).one()
        rows = (joined.filter(total == 0, Student.last_synced_at.isnot(None))
                .order_by(Student.github_username).limit(limit).all())
        text = f"{n - unknown} synced {'student' if n - unknown == 1 else 'students'} with no recorded PRs · {window}."
        if unknown:
            text += f" Excluded {unknown} never synced."
        if len(rows) < n - unknown:
            text += f" Showing {len(rows)}."
        return {"answer": text, "rows": [_row(s, _sync_time(s)) for s in rows]}

    if plan.report == "ranking":
        score = {"total": total, "merged": merged, "open": opened, "closed": closed,
                 "merge_rate": 100.0 * merged / func.nullif(total, 0),
                 "closed_rate": 100.0 * closed / func.nullif(total, 0)}[plan.metric]
        rows = (joined.add_columns(score.label("score"), total.label("total")).filter(score > 0)
                .order_by(score.desc(), total.desc(), Student.id).limit(limit).all())
        metric = _METRICS[plan.metric]
        return {"answer": f"Ranked by {metric} · {window}. Based on PR creation date." if rows
                else f"No students above zero for {metric} · {window}.",
                "rows": [_row(s, f"{s.score:.1f}% of {_prs(s.total)}" if plan.metric.endswith("_rate")
                              else _prs(s.score)) for s in rows]}

    if ids:
        rows = joined.add_columns(total.label("total"), merged.label("merged"), opened.label("opened"),
                                  closed.label("closed")).order_by(Student.github_username).all()
        return {"answer": f"PRs created · {window}." if rows else "No matching active students.",
                "rows": [_row(s, _summary(s) if s.total or s.last_synced_at else "Never synced") for s in rows]}
    row = joined.with_entities(
        func.count(Student.id).label("n"), func.count(Student.last_synced_at).label("synced"),
        func.sum(total).label("total"), func.sum(merged).label("merged"),
        func.sum(opened).label("opened"), func.sum(closed).label("closed"),
    ).one()
    if not row.n:
        return {"answer": "There are no active students yet.", "rows": []}
    return {"answer": f"Class summary · {window}\n{row.synced} of {row.n} active students synced.\n{_summary(row)}",
            "rows": []}
