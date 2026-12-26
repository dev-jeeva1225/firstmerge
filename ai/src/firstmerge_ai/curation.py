"""Score candidate repositories for the curated FirstMerge list.

Usage:
    uv run python -m firstmerge_ai.curation candidates.txt --out ../data

Reads one `owner/name` per line. For each repo it fetches, with one GraphQL call:
metadata, topics, CONTRIBUTING presence, open unassigned beginner issues, and the
last 60 pull requests with their first comments and reviews. It writes
`repos.json` (accepted repos) and `curation-report.md` (every repo with reasons).

This is a curation-time approximation. In production the Spring Boot sync keeps the
full PR history and computes "newcomer" as an author's first PR in the repo
(DECISIONS D6). Here "outside contributor" means anyone who is not an owner, member
or collaborator, and not a bot.

The GitHub token comes from GITHUB_TOKEN, or from `gh auth token` when that is unset.
It is never printed or written anywhere.
"""

from __future__ import annotations

import argparse
import json
import re
import statistics
import time
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx

from firstmerge_ai.github import github_token

GRAPHQL_URL = "https://api.github.com/graphql"
BEGINNER_LABELS = ["good first issue", "good-first-issue", "help wanted", "beginner", "easy"]
INSIDERS = {"OWNER", "MEMBER", "COLLABORATOR"}
BOT_LOGINS = {"dependabot", "renovate", "github-actions", "changeset-bot", "codecov"}
MIN_STARS = 500
MIN_AGE_DAYS = 365
MIN_OUTSIDE_AUTHORS = 4
WINDOW_DAYS = 120

QUERY = """
query($owner: String!, $name: String!, $labels: [String!]) {
  repository(owner: $owner, name: $name) {
    nameWithOwner
    databaseId
    description
    stargazerCount
    isArchived
    isFork
    createdAt
    pushedAt
    primaryLanguage { name }
    languages(first: 6, orderBy: {field: SIZE, direction: DESC}) { nodes { name } }
    repositoryTopics(first: 20) { nodes { topic { name } } }
    defaultBranchRef { name }
    contributingRoot: object(expression: "HEAD:CONTRIBUTING.md") { id }
    contributingGithub: object(expression: "HEAD:.github/CONTRIBUTING.md") { id }
    contributingDocs: object(expression: "HEAD:docs/CONTRIBUTING.md") { id }
    pom: object(expression: "HEAD:pom.xml") { ... on Blob { text } }
    gradle: object(expression: "HEAD:build.gradle") { ... on Blob { text } }
    gradleKts: object(expression: "HEAD:build.gradle.kts") { ... on Blob { text } }
    pyproject: object(expression: "HEAD:pyproject.toml") { ... on Blob { text } }
    requirements: object(expression: "HEAD:requirements.txt") { ... on Blob { text } }
    packageJson: object(expression: "HEAD:package.json") { ... on Blob { text } }
    beginnerIssues: issues(states: OPEN, labels: $labels, first: 50,
                           orderBy: {field: UPDATED_AT, direction: DESC}) {
      totalCount
      nodes { number assignees { totalCount } }
    }
    pullRequests(last: 60, orderBy: {field: CREATED_AT, direction: ASC}) {
      nodes {
        number
        createdAt
        state
        mergedAt
        closedAt
        authorAssociation
        author { login __typename }
        comments(first: 6) { nodes { createdAt authorAssociation author { login __typename } } }
        reviews(first: 4) { nodes { createdAt authorAssociation author { login __typename } } }
      }
    }
  }
}
"""


@dataclass
class RepoScore:
    full_name: str
    accepted: bool
    reasons: list[str] = field(default_factory=list)
    id: int | None = None
    description: str = ""
    stars: int = 0
    stack: list[str] = field(default_factory=list)
    default_branch: str = "main"
    has_contributing: bool = False
    pushed_at: str | None = None
    open_beginner_issues: int = 0
    unassigned_beginner_issues: int = 0
    outside_prs: int = 0
    outside_merged: int = 0
    outside_merge_rate: float | None = None
    outside_authors: int = 0
    created_at: str | None = None
    median_first_reply_h: float | None = None
    score: float = 0.0


def parse_time(value: str | None) -> datetime | None:
    return datetime.fromisoformat(value.replace("Z", "+00:00")) if value else None


MANIFESTS = ("pom", "gradle", "gradleKts", "pyproject", "requirements", "packageJson")


def manifest_text(repo: dict) -> str:
    """Root build files joined, lower-cased. Monorepos with nested builds fall back to topics."""
    return "\n".join(((repo.get(k) or {}).get("text") or "") for k in MANIFESTS).lower()


def infer_stack(repo: dict) -> list[str]:
    languages = [n["name"] for n in repo["languages"]["nodes"]]
    topics = {n["topic"]["name"] for n in repo["repositoryTopics"]["nodes"]}
    build = manifest_text(repo)
    mapping = [
        ("Java", "Java" in languages[:2]),
        (
            "Spring Boot",
            "spring-boot" in build
            or "org.springframework" in build
            or bool(topics & {"spring-boot", "spring", "spring-framework"}),
        ),
        ("Python", "Python" in languages[:2]),
        ("FastAPI", "fastapi" in build or "fastapi" in topics),
        ("TypeScript", "TypeScript" in languages[:2]),
        (
            "React",
            '"react"' in build or bool(topics & {"react", "reactjs", "react-native", "nextjs"}),
        ),
    ]
    return [name for name, present in mapping if present]


def is_bot(author: dict) -> bool:
    login = author.get("login", "")
    return author.get("__typename") == "Bot" or login.endswith("[bot]") or login in BOT_LOGINS


def first_insider_reply(pr: dict, author: str) -> datetime | None:
    replies = pr["comments"]["nodes"] + pr["reviews"]["nodes"]
    times = [
        parse_time(r["createdAt"])
        for r in replies
        if r["authorAssociation"] in INSIDERS
        and r["author"]
        and not is_bot(r["author"])
        and r["author"]["login"] != author
    ]
    return min((t for t in times if t), default=None)


def score_repo(data: dict, now: datetime) -> RepoScore:
    repo = data
    s = RepoScore(full_name=repo["nameWithOwner"], accepted=False)
    s.id = repo["databaseId"]
    s.description = (repo["description"] or "")[:200]
    s.stars = repo["stargazerCount"]
    s.stack = infer_stack(repo)
    s.default_branch = (repo["defaultBranchRef"] or {}).get("name", "main")
    s.has_contributing = any(
        repo[k] for k in ("contributingRoot", "contributingGithub", "contributingDocs")
    )
    s.pushed_at = repo["pushedAt"]
    issues = repo["beginnerIssues"]
    s.open_beginner_issues = issues["totalCount"]
    s.unassigned_beginner_issues = sum(
        1 for i in issues["nodes"] if i["assignees"]["totalCount"] == 0
    )

    since = now - timedelta(days=WINDOW_DAYS)
    reply_hours: list[float] = []
    authors: set[str] = set()
    for pr in repo["pullRequests"]["nodes"]:
        author = pr["author"]
        created = parse_time(pr["createdAt"])
        if not author or is_bot(author):
            continue
        if pr["authorAssociation"] in INSIDERS:
            continue
        if created is None or created < since:
            continue
        s.outside_prs += 1
        authors.add(author["login"])
        if pr["mergedAt"]:
            s.outside_merged += 1
        reply = first_insider_reply(pr, author["login"])
        if reply:
            reply_hours.append((reply - created).total_seconds() / 3600)

    decided = s.outside_prs
    if decided:
        s.outside_merge_rate = round(s.outside_merged / decided, 3)
    if reply_hours:
        s.median_first_reply_h = round(statistics.median(reply_hours), 1)

    s.outside_authors = len(authors)
    s.created_at = repo["createdAt"]
    created_repo = parse_time(s.created_at)
    pushed = parse_time(s.pushed_at)
    checks = [
        (not repo["isArchived"] and not repo["isFork"], "archived or fork"),
        (pushed is not None and pushed > now - timedelta(days=45), "no push in 45 days"),
        (bool(s.stack), "stack outside Java/Spring, Python/FastAPI, React/TS"),
        (s.unassigned_beginner_issues >= 2, "fewer than 2 unassigned beginner issues"),
        (s.outside_prs >= 3, "fewer than 3 outside PRs in the window"),
        (s.outside_merged >= 1, "no outside PR merged in the window (closed to outsiders?)"),
        (s.stars >= MIN_STARS, f"fewer than {MIN_STARS} stars"),
        (
            created_repo is not None and created_repo < now - timedelta(days=MIN_AGE_DAYS),
            "younger than one year",
        ),
        (
            s.outside_authors >= MIN_OUTSIDE_AUTHORS,
            f"fewer than {MIN_OUTSIDE_AUTHORS} distinct outside authors",
        ),
        (
            s.median_first_reply_h is not None and s.median_first_reply_h <= 24 * 7,
            "median first maintainer reply over 7 days",
        ),
    ]
    s.reasons = [reason for ok, reason in checks if not ok]
    s.accepted = not s.reasons

    # Ranking only: faster replies, higher outside merge rate, more open work.
    reply_part = 1 / (1 + (s.median_first_reply_h or 999) / 24)
    s.score = round(
        50 * (s.outside_merge_rate or 0)
        + 35 * reply_part
        + 10 * min(s.unassigned_beginner_issues, 10) / 10
        + 5 * s.has_contributing,
        1,
    )
    return s


def fetch(client: httpx.Client, full_name: str) -> dict | None:
    owner, name = full_name.split("/", 1)
    payload = {
        "query": QUERY,
        "variables": {"owner": owner, "name": name, "labels": BEGINNER_LABELS},
    }
    for attempt in range(3):
        response = client.post(GRAPHQL_URL, json=payload)
        if response.status_code in (502, 503, 504):
            time.sleep(2 * (attempt + 1))
            continue
        response.raise_for_status()
        body = response.json()
        repo = (body.get("data") or {}).get("repository")
        if repo is None:
            return None
        return repo
    return None


def write_report(scores: list[RepoScore], out: Path) -> None:
    accepted = [s for s in scores if s.accepted]
    lines = [
        "# Curation report",
        "",
        f"Generated {datetime.now(UTC):%Y-%m-%d %H:%M} UTC. Window: last {WINDOW_DAYS} days.",
        f"Accepted {len(accepted)} of {len(scores)} candidates.",
        "",
        "| Repo | Stack | Score | Reply (h) | Outside merge rate | Open beginner | Verdict |",
        "|---|---|---|---|---|---|---|",
    ]
    for s in sorted(scores, key=lambda x: (not x.accepted, -x.score)):
        rate = "" if s.outside_merge_rate is None else f"{s.outside_merge_rate:.0%}"
        reply = "" if s.median_first_reply_h is None else f"{s.median_first_reply_h}"
        verdict = "accepted" if s.accepted else "; ".join(s.reasons)
        lines.append(
            f"| {s.full_name} | {', '.join(s.stack)} | {s.score} | {reply} | {rate} "
            f"| {s.unassigned_beginner_issues} | {verdict} |"
        )
    (out / "curation-report.md").write_text("\n".join(lines) + "\n")


def read_opt_outs(text: str) -> tuple[set[str], set[str]]:
    """Parse data/opt-out.txt (D28): `owner/name` or `owner/*` per line, `#` comments, any case.

    The Java sync job reads the same file; both refuse a malformed line rather than guess.
    """
    repos: set[str] = set()
    owners: set[str] = set()
    for raw in text.splitlines():
        line = raw.split("#", 1)[0].strip().lower()
        if not line:
            continue
        if re.fullmatch(r"[a-z0-9][a-z0-9-]{0,38}/\*", line):
            owners.add(line[:-2])
        elif re.fullmatch(r"[a-z0-9][a-z0-9-]{0,38}/[a-z0-9._-]{1,100}", line):
            repos.add(line)
        else:
            raise ValueError(f"Invalid line in the opt-out list: {raw.strip()}")
    return repos, owners


def opted_out(full_name: str, opt_outs: tuple[set[str], set[str]]) -> bool:
    repos, owners = opt_outs
    name = full_name.lower()
    return name in repos or name.split("/", 1)[0] in owners


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("candidates", type=Path)
    parser.add_argument("--out", type=Path, default=Path("../data"))
    parser.add_argument(
        "--opt-out",
        type=Path,
        default=None,
        help="Maintainers' opt-out list (default: <out>/opt-out.txt)",
    )
    args = parser.parse_args()

    opt_out_file = args.opt_out or args.out / "opt-out.txt"
    opt_outs = read_opt_outs(opt_out_file.read_text()) if opt_out_file.exists() else (set(), set())
    candidates = {line.strip() for line in args.candidates.read_text().splitlines() if "/" in line}
    skipped = sorted(n for n in candidates if opted_out(n, opt_outs))
    if skipped:
        print(f"Skipping {len(skipped)} opted-out repos: {', '.join(skipped)}")
    names = sorted(candidates - set(skipped))
    args.out.mkdir(parents=True, exist_ok=True)
    headers = {"Authorization": f"Bearer {github_token()}", "User-Agent": "firstmerge-curation"}
    now = datetime.now(UTC)
    scores: list[RepoScore] = []
    with httpx.Client(headers=headers, timeout=60) as client:
        for i, name in enumerate(names, 1):
            try:
                repo = fetch(client, name)
            except httpx.HTTPError as error:
                print(f"[{i}/{len(names)}] {name}: request failed ({type(error).__name__})")
                continue
            if repo is None:
                print(f"[{i}/{len(names)}] {name}: not found")
                continue
            score = score_repo(repo, now)
            scores.append(score)
            print(f"[{i}/{len(names)}] {name}: {'ok' if score.accepted else 'skip'}")

    accepted = sorted((s for s in scores if s.accepted), key=lambda s: -s.score)
    (args.out / "repos.json").write_text(
        json.dumps(
            [
                {k: v for k, v in asdict(s).items() if k not in ("accepted", "reasons")}
                for s in accepted
            ],
            indent=2,
        )
        + "\n"
    )
    write_report(scores, args.out)
    print(f"Accepted {len(accepted)} of {len(scores)}. Wrote {args.out}/repos.json")


if __name__ == "__main__":
    main()
