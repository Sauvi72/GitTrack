"""Turn common dashboard questions into bounded report requests without remote calls."""
import re
from typing import Literal

from pydantic import BaseModel, ConfigDict


class Plan(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)
    report: Literal["summary", "ranking", "inactive", "improving", "repositories", "organizations",
                    "pull_requests", "merges", "code", "students", "score", "sync", "help", "unsupported"]
    period: Literal["today", "yesterday", "7d", "14d", "30d", "90d", "this_week", "this_month", "this_year", "all"]
    metric: Literal["total", "merged", "open", "closed", "merge_rate", "closed_rate"]
    students: tuple[str, ...]
    limit: int
    guidance: str
    project: str = ""


class Interpretation(Plan):
    # Strict structured output requires every property, even an empty project.
    project: str


PERIODS = {"today": "today", "yesterday": "yesterday", "7d": "last 7 days", "14d": "last 14 days",
           "30d": "last 30 days", "90d": "last 90 days", "this_week": "this week",
           "this_month": "this month", "this_year": "this year", "all": "all time"}
_ALIASES = {label: key for key, label in PERIODS.items()}
_ALIASES.update({"last week": "7d", "last 1 week": "7d", "last month": "30d", "all-time": "all"})
for days in (7, 14, 30, 90):
    for prefix in ("past ", "in ", "previous ", ""):
        _ALIASES[f"{prefix}{days} days"] = f"{days}d"
_PERIOD = re.compile(r"(?<![\w@-])(" + "|".join(_ALIASES) + r")(?![\w-])")
_PROJECT = re.compile(r"(?<![\w@./-])(?:in |on |to |for )?([\w-]+/[\w.-]+)(?![\w./-])")
_OWNER = re.compile(r"\b(?:in|to|on) (?:the )?(?:org(?:anization)? )?([\w-]+)(?: org(?:anization)?)?$")
_NAME = re.compile(r"@?[\w.'-]+(?: [\w.'-]+){0,7}")
_PR = {"pr", "prs"}
_STATUS = {"merged": "merged", "merges": "merged", "open": "open", "unmerged": "closed", "closed": "closed"}
_REPORTS = {
    "repositories": {"repos", "repositories", "repo", "repository"},
    "organizations": {"orgs", "org", "organizations", "organisations", "organization", "owners"},
    "code": {"code", "commits", "commit", "additions", "deletions", "files", "lines"},
    "sync": {"sync", "synced", "synchronization"},
    "score": {"score", "rating"},
}
_SUMMARY = _PR | set(_STATUS) | {"summary", "summarize", "stats", "performance", "contributions",
                                "contribution", "activity", "merge", "ratio", "rate", "breakdown"}
_TERMS = _SUMMARY.union(*_REPORTS.values())
_FILLER = set("""a an about all any are at be by can class count created create did do does for from give has have
how in is last latest list made make many me my of on opened please recent show student students tell the their
this to total was were what when which who with you active changed added deleted number raised raise submitted
submit got get had been so far top most highest best contributors contributor ranking rank leaderboard no
improved improvement details status across entire our done send sent contributed contribute worked work
tracked tracking directory there during we here contributing performer performers""".split())
_KNOWN = _TERMS | _FILLER


def _help(text):
    if re.fullmatch(r"what (?:is|are) (?:a )?(?:prs?|pull requests?)", text):
        return "A pull request proposes changes to a repository. GitTrack shows whether it is open, merged or closed without merging."
    if re.fullmatch(r"(?:how (?:do i|can i|to) |where (?:can|do) i )(?:add|track) (?:a |an )?(?:new )?students?", text):
        return "Open Students, select Add Student and enter the GitHub username. Open the profile to check the first sync."
    if re.fullmatch(r"(?:how (?:do i|can i|to) |where (?:can|do) i )(?:sync|refresh|update)(?: .*students?| .*prs?| .*data)?", text):
        return "Open Students, select a profile and click Sync Now. Check Last synced before relying on today's counts."
    if re.fullmatch(r"(?:what is|how (?:is|do you calculate)) (?:the )?merge (?:ratio|rate)(?: calculated)?", text):
        return "The merge rate is merged PRs divided by all PRs created in the selected period, including open PRs."
    if re.fullmatch(r"(?:how (?:is|does)|what is) (?:the )?(?:contribution )?score(?: work| calculated)?", text):
        return ("External PRs earn up to 2 points for acceptance, 1 for merged volume and 2 for project reach "
                "from program history or repository stars. Open PRs and personal repositories are excluded.")
    if text in {"help", "what can you do", "what can i ask"}:
        return ("Ask about a student by name or @username, compare students with “vs”, or ask about the class. "
                "Try “Top contributors this week”, “List open PRs” or “How do I sync a student?”")


def shortcut(question: str, *, profile=False, previous=None) -> Plan | None:
    text = " ".join(question.lower().replace("’", "'").split()).rstrip("?.!")
    text = re.sub(r"'s\b", "", text)
    guidance = _help(text)
    if guidance:
        return Plan(report="help", period="all", metric="total", students=(), limit=5, guidance=guidance)

    text = re.sub(r"\bpull requests?\b", "prs", text)
    text = re.sub(r"^tell me about ", "summarize ", text)
    projects = _PROJECT.findall(text)
    if len(projects) > 1:
        return None
    project = projects[0] if projects else ""
    text = _PROJECT.sub(" ", text)
    dates = _PERIOD.findall(text)
    if len(dates) > 1:
        return None
    period = _ALIASES[dates[0]] if dates else "all"
    text = " ".join(_PERIOD.sub(" ", text).split()).strip(", ")
    owner = _OWNER.search(text)
    if (owner and not text.startswith("compare ") and owner[1] not in _KNOWN - {"org"}
            and not project and not owner[1].isdigit()):
        project = owner[1]
        text = text[:owner.start()].strip()
    if dates and previous and text in {"", "and", "what about", "how about", "and for", "what about for"}:
        prior = shortcut(previous, profile=profile)
        if prior and prior.report not in ("help", "sync", "students") and not project:
            return prior.model_copy(update={"period": period})
        return None
    if previous and re.match(r"^(?:what about|how about|and) ", text):
        prior = shortcut(previous, profile=profile)
        subject = re.sub(r"^(?:what about|how about|and) ", "", text)
        if (prior and prior.report in ("summary", "merges", "repositories", "organizations", "code", "pull_requests")
                and _NAME.fullmatch(subject) and not set(subject.split()) & (_KNOWN | {"him", "her", "them"})):
            return prior.model_copy(update={"students": (subject,), "period": period if dates else prior.period,
                                            "project": project or prior.project})
        return None

    # Keep comparison names intact, including middle names and GitHub handles.
    if re.search(r"(?:^compare | vs\.? | versus )", text):
        text = re.sub(r"^compare ", "", text)
        text = re.sub(r"(?: (?:compare|their|performance|in|for|the|pr|prs))+$", "", text)
        pair = re.split(r" (?:vs\.?|versus|and|with|to) ", text)
        if 2 <= len(pair) <= 4 and all(_NAME.fullmatch(n) for n in pair):
            return Plan(report="summary", period=period, metric="total", students=tuple(pair),
                        project=project, limit=len(pair), guidance="")
        return None

    if re.search(r"(?<![\w@-])(?:why|where|compare|versus|delete|remove|add|edit|between|and|or|than|before|after|since|without|except|not|never)(?![\w-])", text):
        return None
    limit_match = re.search(r"\b(?:top|last|latest|list|show) (\d{1,2})\b", text)
    limit = int(limit_match[1]) if limit_match else 5
    if limit_match:
        text = text[:limit_match.start(1)] + text[limit_match.end():]
    tokens = text.replace(",", " ").split()
    words = set(tokens)
    student_list = "students" in words and not words & (_TERMS | {"most", "top", "improved"})
    ranking = bool(words & {"most", "top", "highest", "best", "rank", "ranking", "leaderboard", "contributors"})
    if not (words & _TERMS or ranking or student_list or "improved" in words or dates or project):
        return None
    if words & {"his", "her", "their", "them", "he", "she", "my", "it", "explain", "mean", "means", "difference"}:
        return None
    if "no" in words and words.intersection(_STATUS):
        return None
    # Unknown filters and complex questions belong to the structured interpreter.
    remaining = [i for i, token in enumerate(tokens) if token not in _KNOWN]
    names = ()
    if remaining:
        name = " ".join(tokens[remaining[0]:remaining[-1] + 1])
        if (remaining[-1] - remaining[0] + 1 != len(remaining) or not _NAME.fullmatch(name)
                or any(t.isdecimal() for t in name.split()) or " @" in name):
            return None
        if not words & _TERMS and not dates and not project:
            return None
        names = (name,)
    elif "this student" in text or (profile and not words & {"class", "students", "who", "our", "summarize"}
                                   and (not ranking or words & (_REPORTS["repositories"] | _REPORTS["organizations"]))):
        names = ("$current",)

    metric = next((value for word, value in _STATUS.items() if word in words), "total")
    if words & {"ratio", "rate"}:
        metric = "closed_rate" if metric == "closed" else "merge_rate"
    report = next((key for key, terms in _REPORTS.items() if terms & words), "summary")
    if "no" in words and words & _PR and "who" in words:
        report = "inactive"
    elif "improved" in words or "improvement" in words:
        report = "improving"
    elif student_list:
        report = "students"
    elif report == "summary":
        if ranking or (("who" in words or "which students" in text) and words & _PR):
            report = "ranking"
            if words & {"contributors", "contributing", "leaderboard", "performer", "performers"} and not words & _PR:
                metric = "merged"
        elif dates and metric == "merged" and not words & {"created", "opened", "submitted", "raised"}:
            report = "merges"
        elif words & {"list", "latest", "recent", "which", "details"} or ("show" in words and words & _PR):
            report = "pull_requests"
    if not dates and report in ("inactive", "improving"):
        period = "7d"
    if report == "sync" and "sync" in words and "last" not in words and "when" not in words:
        return None
    if report in ("sync", "students") and (project or dates):
        return None
    return Plan(report=report, period=period, metric=metric, students=names, project=project, limit=limit, guidance="")
