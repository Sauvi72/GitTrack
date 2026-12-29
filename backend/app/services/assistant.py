"""Bounded, read-only reports. Only these SQLAlchemy expressions can be selected by the model."""
import datetime
import re

from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.database.session import utcnow
from app.models.pull_request import PullRequest as PR
from app.models.student import Student
from app.services.analytics_service import get_timezone_bounds
from app.services.dashboard_cache import cached_dashboard
from app.services.assistant_questions import PERIODS, Plan
from app.services.comparison import comparison


_METRICS = {"total": "PRs created", "merged": "merged PRs", "open": "open PRs",
            "closed": "closed unmerged PRs", "merge_rate": "merge rate", "closed_rate": "closed unmerged rate"}


def ground_names(db: Session, plan: Plan, question: str, previous: str | None) -> Plan:
    """Repair truncated or split model names using complete phrases present in the question.

    Only query candidate display names, never transfer the directory to the model.
    Explicit handles stay exact, even if the interpreter removed the @.
    """
    def tokens(text):
        return re.findall(r"@?[\w.'-]+", re.sub(r"['’]s\b", "", text.lower().replace("’", "'")))

    words = tokens(question.rstrip("?.!"))
    names = [" ".join(n.lower().replace("’", "'").split()) for n in plan.students]
    normalized = " " + " ".join(words).replace("@", "") + " "
    if previous and names and not any(f" {n.lstrip('@')} " in normalized for n in names):
        words = tokens(previous.rstrip("?.!"))
    phrases = {" ".join(words[i:j]) for i in range(len(words))
               for j in range(i+2, min(i+8, len(words))+1) if not any(w.startswith("@") for w in words[i:j])}
    display = _display()
    full = set()
    if phrases and len(phrases) <= 500:
        full = {row[0] for row in db.query(display).filter(Student.is_active.is_(True), display.in_(phrases))}
    if not names:
        explicit = full | {w for w in words if w.startswith("@")}
        names = sorted(explicit, key=lambda n: (" ".join(words).find(n), -len(n)))
    fixed = []
    for name in names:
        handle = "@" + name.lstrip("@")
        if handle in words:
            fixed.append(handle)
            continue
        matches = [n for n in full if f" {name} " in f" {n} "]
        if matches:
            longest = max(matches, key=len)
            if all(f" {other} " in f" {longest} " for other in matches):
                if longest not in fixed:
                    fixed.append(longest)
                continue
        fixed.append(name)
    return plan.model_copy(update={"students": tuple(fixed)})


def _display():
    return func.lower(func.replace(func.trim(Student.display_name), "’", "'"))


def _resolve(db, plan, current):
    """A bare first name must be unique. Explicit @handles only match usernames."""
    names = plan.students
    if len(names) > 4:
        return {"answer": "Compare up to four students at a time.", "rows": []}
    ids = []
    for name in names:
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
        display = _display()
        condition = login == target
        if not name.startswith("@"):
            # Match complete leading words only. "Sam" must never silently select "Samuel".
            condition = or_(condition, display == target, display.startswith(target + " ", autoescape=True))
        matches = (db.query(Student.id, Student.github_username, Student.display_name)
                   .filter(Student.is_active.is_(True), condition)
                   .order_by(login).limit(7).all())
        if not matches:
            return {"unmatched": name, "answer": f'No active student matches “{name}”. Check the spelling or try their @username.',
                    "rows": []}
        if len(matches) > 1:
            result = {"answer": f'Which “{name}” do you mean?', "rows": [], "choices": [],
                      "ambiguous": name}
            for student in matches[:6]:
                result["choices"].append({"label": student.display_name or student.github_username,
                                          "username": student.github_username})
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
    if plan.report == "students":
        count = students.count()
        rows = students.order_by(Student.github_username).limit(limit).all()
        return {"answer": f"{count} active students. Showing {len(rows)}.",
                "rows": [_row(s, s.display_name or s.github_username) for s in rows]}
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
    window = PERIODS[period]
    if plan.project:
        window += f" · {plan.project}"
    created = PR.created_at_github
    base = db.query(PR.student_id)
    if ids:
        base = base.filter(PR.student_id.in_(ids))
    if plan.project:
        column = PR.repository_full_name if "/" in plan.project else PR.repository_owner
        base = base.filter(func.lower(column) == plan.project.lower())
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
        timestamp = PR.merged_at if plan.report == "merges" else created
        base = base.filter(timestamp >= start, timestamp <= end)
    if len(ids) >= 2 and plan.report == "summary":
        return comparison(students, base, ids, window)
    if plan.report == "score":
        if len(ids) != 1:
            return {"answer": "Enter one student’s name for a score, or compare students with vs.", "rows": []}
        result = comparison(students, base, ids, window)
        if "comparison" not in result:
            return result
        person = result["comparison"]["students"][0]
        points = person["points"]
        if not points:
            return {"answer": f"No decided external PRs for @{person['username']} · {window}.", "rows": []}
        return {"answer": f"@{person['username']} · {person['score']:.2f} / 5 · {window}",
                "rows": [{"label": label, "value": f"{points[key]:.2f} / {maximum}"}
                         for label, key, maximum in (("Acceptance", "acceptance", 2),
                                                     ("Volume", "volume", 1), ("Project reach", "reach", 2))]}

    if plan.report in ("pull_requests", "merges", "repositories", "organizations", "code"):
        base = base.join(Student, Student.id == PR.student_id).filter(Student.is_active.is_(True))
        if ids:
            window += " · " + ", ".join("@" + s.github_username for s in students.all())
        status = {"open": "OPEN", "closed": "CLOSED_UNMERGED", "merged": "MERGED"}.get(plan.metric)
        if plan.report == "merges":
            status = "MERGED"
        if status:
            base = base.filter(PR.status == status)
        if status and plan.report != "merges":
            window += " · " + _METRICS[plan.metric]
        if plan.report in ("pull_requests", "merges"):
            by_merge = plan.report == "merges"
            timestamp = PR.merged_at if by_merge else created
            rows = (base.add_columns(PR.repository_full_name, PR.pr_number, PR.title, PR.status,
                                     Student.github_username, func.count().over().label("total"))
                    .order_by(timestamp.desc().nulls_last(), PR.id.desc()).limit(limit).all())
            total = rows[0].total if rows else 0
            answer = f"{_prs(total)} {'merged' if by_merge else 'created'} · {window}."
            if total > len(rows):
                answer += f" Showing the latest {len(rows)}."
            return {"answer": answer, "rows": [
                {"label": f"{r.repository_full_name}#{r.pr_number}", "repo": r.repository_full_name,
                 "number": r.pr_number,
                 "value": f"@{r.github_username} · {r.status.lower().replace('_', ' ')} · {r.title}"}
                for r in rows]}
        if plan.report == "code":
            row = base.with_entities(func.count(), func.sum(PR.commits), func.sum(PR.changed_files),
                                     func.sum(PR.additions), func.sum(PR.deletions)).one()
            if not any(row[1:]):
                return {"answer": f"No recorded code details · {window}.", "rows": []}
            return {"answer": f"Recorded changes across {_prs(row[0])} · {window}. Some PRs may lack details.",
                    "rows": [{"label": label, "value": str(value)} for label, value in
                             zip(("Commits", "File changes", "Lines added", "Lines deleted"), row[1:])]}
        owners = plan.report == "organizations"
        if owners:
            base = base.filter(func.lower(PR.repository_owner) != func.lower(Student.github_username))
        group = PR.repository_owner if owners else PR.repository_full_name
        rows = (base.with_entities(func.min(group), func.count()).group_by(func.lower(group))
                .order_by(func.count().desc(), func.lower(group)).limit(limit).all())
        label = "External owners (organizations and individuals)" if owners else "Repositories"
        return {"answer": f"{label} by PRs created · {window}." if rows else f"No recorded PRs · {window}.",
                "rows": [{"label": item, "value": _prs(n)} for item, n in rows]}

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
        return {"answer": (f"PRs created · {window}. Last sync: {_sync_time(rows[0])}."
                           if rows else "No matching active students."),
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
