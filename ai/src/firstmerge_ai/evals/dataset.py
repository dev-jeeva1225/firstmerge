"""Builds the brief eval set from real beginner issues that a merged PR fixed.

Each case is one closed beginner issue, the code as it was before the fix, and the
source files the fix changed. A retriever or a brief is judged on whether it points a
newcomer at those files.

Leakage rules (DECISIONS D16):
- The code snapshot is the fix PR's base commit (`baseRefOid`). The fix only reaches the
  base branch through that PR, so the snapshot does not contain it. A merge commit's first
  parent would leak part of the fix for rebase merges.
- Only files that already existed are ground truth. A file the fix added cannot be found
  in the snapshot, so it is dropped; a case with no such file left is skipped.
- Issues are taken from `--since` to `--until`, newest created first, so most are newer than
  the models' training data and later activity on an issue does not change the selection.
- The split into dev and holdout is by repository, so the two sets never share a codebase.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Iterable
from datetime import datetime
from pathlib import Path, PurePosixPath

import httpx
from pydantic import BaseModel

from firstmerge_ai.evals.files import is_candidate
from firstmerge_ai.github import graphql

BEGINNER_LABELS = ["good first issue", "good-first-issue", "help wanted", "beginner", "easy"]
MAX_GOLD_FILES = 8
MAX_CHANGED_FILES = 25
MIN_BODY_CHARS = 30
MAX_BODY_CHARS = 4000
MAX_REPO_KB = 400_000
HOLDOUT_SHARE = 0.35
GOLD_CHANGES = frozenset({"MODIFIED", "CHANGED", "DELETED"})

QUERY = """
query($owner: String!, $name: String!, $labels: [String!]) {
  repository(owner: $owner, name: $name) {
    diskUsage
    issues(states: CLOSED, labels: $labels, first: 40,
           orderBy: {field: CREATED_AT, direction: DESC}) {
      nodes {
        number title body url createdAt closedAt stateReason
        labels(first: 10) { nodes { name } }
        closedByPullRequestsReferences(first: 5, includeClosedPrs: false) {
          totalCount
          nodes {
            number merged mergedAt baseRefOid changedFiles
            files(first: 60) { nodes { path changeType } }
          }
        }
      }
    }
  }
}
"""


class EvalCase(BaseModel):
    id: str
    repo: str
    stack: list[str]
    issue_number: int
    issue_url: str
    title: str
    body: str
    labels: list[str]
    created_at: datetime
    closed_at: datetime
    fix_pr: int
    base_sha: str
    gold_files: list[str]
    changed_files: list[str]


def split_of(repo: str) -> str:
    """Stable repo-level split: the same repo always lands in the same set."""
    bucket = int(hashlib.sha256(repo.lower().encode()).hexdigest()[:8], 16) / 0xFFFFFFFF
    return "holdout" if bucket < HOLDOUT_SHARE else "dev"


def case_from_issue(
    repo: str, stack: list[str], issue: dict, since: datetime, until: datetime | None = None
) -> EvalCase | None:
    """Turns one GraphQL issue node into a case, or None when it does not qualify."""
    if issue.get("stateReason") != "COMPLETED":
        return None
    created = datetime.fromisoformat(issue["createdAt"].replace("Z", "+00:00"))
    if created < since or (until is not None and created >= until):
        return None
    body = (issue.get("body") or "").strip()
    if len(body) < MIN_BODY_CHARS:
        return None
    refs = issue["closedByPullRequestsReferences"]
    if refs.get("totalCount", 0) > len(refs["nodes"]):  # more linked PRs than we can see
        return None
    merged = [pr for pr in refs["nodes"] if pr and pr.get("merged")]
    if len(merged) != 1:  # no fix, or several: the ground truth would be ambiguous
        return None
    pr = merged[0]
    files = pr["files"]["nodes"]
    if pr["changedFiles"] > MAX_CHANGED_FILES or len(files) < pr["changedFiles"]:
        return None
    # Only paths that exist at base_sha can be gold. GitHub reports a renamed or copied file
    # under its new path, which the snapshot does not have, so those are left out like additions.
    gold = sorted(
        {f["path"] for f in files if f["changeType"] in GOLD_CHANGES and is_candidate(f["path"])}
    )
    if not gold or len(gold) > MAX_GOLD_FILES:
        return None
    return EvalCase(
        id=f"{repo}#{issue['number']}",
        repo=repo,
        stack=stack,
        issue_number=issue["number"],
        issue_url=issue["url"],
        title=issue["title"],
        body=body[:MAX_BODY_CHARS],
        labels=[label["name"] for label in issue["labels"]["nodes"]],
        created_at=created,
        closed_at=datetime.fromisoformat(issue["closedAt"].replace("Z", "+00:00")),
        fix_pr=pr["number"],
        base_sha=pr["baseRefOid"],
        gold_files=gold,
        changed_files=sorted(f["path"] for f in files),
    )


def cases_for_repo(
    http: httpx.Client, repo: dict, since: datetime, until: datetime | None, per_repo: int
) -> list[EvalCase]:
    owner, name = repo["full_name"].split("/", 1)
    data = graphql(http, QUERY, {"owner": owner, "name": name, "labels": BEGINNER_LABELS})
    node = (data or {}).get("repository")
    if not node or (node.get("diskUsage") or 0) > MAX_REPO_KB:
        return []
    found: list[EvalCase] = []
    for issue in node["issues"]["nodes"]:
        case = case_from_issue(repo["full_name"], repo.get("stack", []), issue, since, until)
        if case:
            found.append(case)
        if len(found) == per_repo:
            break
    return found


def write_jsonl(path: Path, cases: Iterable[EvalCase]) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    rows = sorted(cases, key=lambda c: c.id)
    path.write_text("".join(c.model_dump_json() + "\n" for c in rows))
    return len(rows)


def read_jsonl(path: Path) -> list[EvalCase]:
    return [EvalCase.model_validate(json.loads(line)) for line in path.read_text().splitlines()]


GENERIC_STEMS = frozenset(
    "index main app utils util types type __init__ config core base common helpers helper "
    "constants models model views view api client server tasks task query group video "
    "settings routes schema cli lib mod errors error test tests".split()
)


def names_a_gold_file(case: EvalCase) -> bool:
    """True when the issue text names a gold file, which makes the case an easy one.

    Matches the file name with its extension anywhere, or the bare name as a whole
    identifier when it is specific enough (`UploadQueue` yes, `index` or `app` no).
    """
    text = f"{case.title}\n{case.body}"
    for path in case.gold_files:
        name = PurePosixPath(path)
        if name.name in text:
            return True
        stem = name.stem
        if len(stem) >= 4 and stem.lower() not in GENERIC_STEMS:
            if re.search(rf"(?<![A-Za-z0-9_]){re.escape(stem)}(?![A-Za-z0-9_])", text):
                return True
    return False
