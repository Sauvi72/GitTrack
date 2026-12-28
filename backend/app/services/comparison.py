"""Read-only side-by-side reports for up to four active students."""
import json
from functools import lru_cache
from pathlib import Path

from sqlalchemy import func, select

from app.models.pull_request import PullRequest as PR
from app.models.student import Student


@lru_cache(maxsize=1)
def _programs():
    return json.loads(Path(__file__).with_name("program_history.json").read_text())


def _outcome_score(merged, closed):
    # Four points for acceptance among decided external PRs, one for repeat acceptance.
    if merged + closed == 0:
        return None
    return round(4 * merged / (merged + closed) + int(merged >= 2), 1)


def comparison(students, base, ids, window):
    profiles = {s.id: s for s in students.all()}
    if len(profiles) != len(ids):
        return {"answer": "One of these profiles is unavailable. Check the active student list.", "rows": []}

    people = {}
    for sid in ids:
        s = profiles[sid]
        people[sid] = {
            "id": sid, "username": s.github_username, "name": s.display_name or s.github_username,
            "synced_at": s.last_synced_at.isoformat() + "Z" if s.last_synced_at else None,
            "total": 0, "merged": 0, "open": 0, "closed": 0, "repositories": 0, "owners": 0,
            "external_merged": 0, "external_closed": 0, "examples": [],
        }

    # The caller already constrained the student IDs and PR creation window.
    owner = func.lower(PR.repository_owner)
    groups = base.add_columns(
        owner.label("owner"), func.min(PR.repository_owner).label("display"),
        func.count(PR.id).label("total"),
        func.count().filter(PR.status == "MERGED").label("merged"),
        func.count().filter(PR.status == "OPEN").label("opened"),
        func.count().filter(PR.status == "CLOSED_UNMERGED").label("closed"),
        func.count(func.distinct(func.lower(PR.repository_full_name))).label("repos"),
    ).group_by(PR.student_id, owner)

    owners = {}
    for row in groups:
        person = people[row.student_id]
        person["total"] += row.total
        person["merged"] += row.merged
        person["open"] += row.opened
        person["closed"] += row.closed
        person["repositories"] += row.repos
        if row.owner in ("", "unknown", person["username"].lower()):
            continue
        person["owners"] += 1
        person["external_merged"] += row.merged
        person["external_closed"] += row.closed
        group = owners.setdefault(row.owner, {"name": row.display, "activity": {}})
        group["activity"][row.student_id] = {
            "total": row.total, "merged": row.merged, "open": row.opened, "closed": row.closed,
        }

    for person in people.values():
        person["score"] = _outcome_score(person["external_merged"], person["external_closed"])
        person["merge_rate"] = round(100 * person["merged"] / person["total"], 1) if person["total"] else None

    # Include up to three concrete examples per student for human review. Reuse
    # exactly the same date, author and external-owner filters as the score.
    if any(p["score"] is not None for p in people.values()):
        sample = (base.join(Student, Student.id == PR.student_id)
                  .filter(owner.notin_(("", "unknown", func.lower(Student.github_username))),
                          PR.status.in_(("MERGED", "CLOSED_UNMERGED")))
                  .add_columns(PR.repository_full_name, PR.pr_number, PR.title, PR.status,
                               func.row_number().over(partition_by=PR.student_id,
                                                      order_by=(PR.created_at_github.desc(), PR.id.desc())).label("rn"))
                  .subquery())
        for item in base.session.execute(select(sample).where(sample.c.rn <= 3).order_by(sample.c.rn)):
            people[item.student_id]["examples"].append({
                "repo": item.repository_full_name, "number": item.pr_number, "title": item.title,
                "merged": item.status == "MERGED",
            })

    def order(item):
        handle, group = item
        activity = group["activity"]
        return -len(activity), -sum(a["total"] for a in activity.values()), handle

    visible = [
        {**group, "programs": _programs().get(handle, {})}
        for handle, group in sorted(owners.items(), key=order)[:60]
    ]
    return {
        "answer": f"Student comparison · {window}",
        "comparison": {"students": list(people.values()), "owners": visible, "owner_count": len(owners)},
        # Older frontends can still open the profiles during a rolling deployment.
        "rows": [{"student_id": p["id"], "label": "@" + p["username"],
                  "value": f"{p['total']} created · {p['merged']} merged"} for p in people.values()],
    }
