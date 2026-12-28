"""Read-only side-by-side reports for up to four active students."""
import json
from functools import lru_cache
from pathlib import Path

from sqlalchemy import func, select

from app.models.pull_request import PullRequest as PR
from app.models.repository_stats import RepositoryStats
from app.models.student import Student


@lru_cache(maxsize=1)
def _programs():
    return json.loads(Path(__file__).with_name("program_history.json").read_text())


def _program_years(programs):
    # Count a year once, including when multiple programs or terms overlap.
    return len({period[:4] for rounds in programs.values() for period in rounds})


def _reach_level(years, stars):
    star_level = sum((stars or 0) >= cutoff for cutoff in (100, 500, 1000, 5000, 10000))
    return min(5, max(years, star_level))


def _score(person, projects):
    """Credit the 20 highest-reach merges, independent of the owner display limit."""
    merged, closed = person["external_merged"], person["external_closed"]
    person["score"] = None
    person["points"] = None
    if not merged + closed:
        return

    remaining = 20
    units = 0
    for level, repo, count, stars, activity in sorted(projects, key=lambda p: (-p[0], p[1])):
        if not level or not remaining:
            break
        credited = min(count, remaining)
        remaining -= credited
        units += credited * level
        activity["credits"].append({
            "repo": repo, "stars": stars, "credited": credited, "points": credited * level / 50,
        })

    points = {
        "acceptance": round(2 * merged / (merged + closed), 2),
        "volume": min(merged, 10) / 10,
        "reach": units / 50,
    }
    person["points"] = points
    person["score"] = round(sum(points.values()), 2)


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
            "external_merged": 0, "external_closed": 0, "examples": [], "missing_stars": 0,
        }

    # The caller already constrained the student IDs and PR creation window.
    owner = func.lower(PR.repository_owner)
    repo = func.lower(PR.repository_full_name)
    groups = base.outerjoin(RepositoryStats, RepositoryStats.full_name == repo).add_columns(
        owner.label("owner"), func.min(PR.repository_owner).label("display"),
        repo.label("repo"), RepositoryStats.stars,
        func.count(PR.id).label("total"),
        func.count().filter(PR.status == "MERGED").label("merged"),
        func.count().filter(PR.status == "OPEN").label("opened"),
        func.count().filter(PR.status == "CLOSED_UNMERGED").label("closed"),
    ).group_by(PR.student_id, owner, repo, RepositoryStats.stars)

    owners = {}
    projects = {sid: [] for sid in ids}
    for row in groups:
        person = people[row.student_id]
        person["total"] += row.total
        person["merged"] += row.merged
        person["open"] += row.opened
        person["closed"] += row.closed
        person["repositories"] += 1
        if row.owner in ("", "unknown", person["username"].lower()):
            continue
        person["external_merged"] += row.merged
        person["external_closed"] += row.closed
        if row.owner not in owners:
            programs = _programs().get(row.owner, {})
            owners[row.owner] = {"name": row.display, "activity": {}, "programs": programs,
                                 "program_years": _program_years(programs)}
        group = owners[row.owner]
        if row.student_id not in group["activity"]:
            person["owners"] += 1
            group["activity"][row.student_id] = {
                "total": 0, "merged": 0, "open": 0, "closed": 0, "credits": [],
            }
        activity = group["activity"][row.student_id]
        activity["total"] += row.total
        activity["merged"] += row.merged
        activity["open"] += row.opened
        activity["closed"] += row.closed
        if row.merged:
            level = _reach_level(group["program_years"], row.stars)
            projects[row.student_id].append((level, row.repo, row.merged, row.stars, activity))
            if row.stars is None and group["program_years"] < 5:
                person["missing_stars"] += 1

    for person in people.values():
        _score(person, projects[person["id"]])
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

    visible = [group for _, group in sorted(owners.items(), key=order)[:60]]
    return {
        "answer": f"Student comparison · {window}",
        "comparison": {"students": list(people.values()), "owners": visible, "owner_count": len(owners)},
        # Older frontends can still open the profiles during a rolling deployment.
        "rows": [{"student_id": p["id"], "label": "@" + p["username"],
                  "value": f"{p['total']} created · {p['merged']} merged"} for p in people.values()],
    }
