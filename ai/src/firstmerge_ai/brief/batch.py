"""Batch job: build briefs for free beginner issues and keep them fresh (Phase 3c).

Runs in GitHub Actions after each sync (`.github/workflows/briefs.yml`), never on a click:
downloading a repo takes too long for a request, and a batch keeps LLM use inside free
quotas (DECISIONS D19).

One run:
1. Read the exported catalogue and the brief store's index.
2. Drop index entries for issues that left the catalogue (closed, or repo dropped).
3. Ask GitHub, one query per repo, which built briefs now cite changed code.
4. Pick at most `max_new` jobs, at most `per_repo` per repo, most useful first.
5. Per repo: one tarball at the default branch head, then one LLM call per issue.
   Every brief is validated (citations, no patch) before it is stored.
6. With the time left, keyword pages (no LLM, D21) for free issues that have no tour,
   at most `keyword_repos` repos per run, so every issue's Understand step works.

    uv run python -m firstmerge_ai.brief.batch --catalog ../web/public/data/catalog.json \
        --store ../.briefs --max-new 3
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from collections import Counter, defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Protocol

import httpx

from firstmerge_ai.brief.keyword import keyword_picks
from firstmerge_ai.brief.pipeline import BriefResult, make_brief
from firstmerge_ai.brief.store import (
    Entry,
    Index,
    KeywordEntry,
    KeywordFile,
    Store,
    StoredBrief,
    StoredFile,
    StoredKeyword,
    blob_oid,
    key,
    snippet,
)
from firstmerge_ai.evals.source import checkout, read_sources
from firstmerge_ai.github import client, graphql
from firstmerge_ai.llm import LlmClient, load_local_env
from firstmerge_ai.prompts import PROMPT_VERSION

MAX_ATTEMPTS = 2  # failed briefs are retried once, a day later, unless something changes
RETRY_AFTER = timedelta(days=1)
MAX_BODY_CHARS = 4000  # same cap as the eval set, so evals measure what production sends
MAX_LLM_FAILURES = 2  # provider failures in a row before the run stops early
MAX_PRUNE_SHARE = 0.5  # a catalogue that drops more than this share of briefs is suspect

# Work order: briefs that may now point at the wrong code come first, new briefs next,
# then rebuilds for a new prompt version, then retries of failed briefs. Issue edits are
# not a trigger: `updatedAt` also moves on every comment ("can I take this?"), and
# rebuilding on each one would spend the quota on briefs that did not change.
KIND_ORDER = {"code changed": 0, "new": 1, "prompt": 2, "retry": 3}


class SuspectCatalogue(Exception):
    """The catalogue looks broken: the run stops before it deletes anything."""


@dataclass(frozen=True)
class Issue:
    repo: str
    number: int
    title: str
    updated_at: datetime
    score: float | None

    @property
    def key(self) -> str:
        return key(self.repo, self.number)


@dataclass(frozen=True)
class Job:
    issue: Issue
    kind: str


@dataclass(frozen=True)
class IssueText:
    title: str
    body: str
    updated_at: datetime
    open: bool


class Source(Protocol):
    """Everything the job reads from GitHub. Tests pass a fake."""

    def head(self, repo: str, paths: Iterable[str]) -> tuple[str, dict[str, str | None]]: ...

    def issues(self, repo: str, numbers: Iterable[int]) -> dict[int, IssueText]: ...

    def checkout(self, repo: str, sha: str) -> Path: ...


def parse_time(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def catalogue_issues(catalog: dict) -> tuple[list[Issue], set[str]]:
    """Free issues worth a brief, and the keys of every issue the catalogue still lists."""
    free: list[Issue] = []
    listed: set[str] = set()
    for repo in catalog.get("repos", []):
        for issue in repo.get("issues", []):
            listed.add(key(repo["fullName"], issue["number"]))
            if repo.get("closedToOutsiders") or issue.get("claimed"):
                continue
            free.append(
                Issue(
                    repo["fullName"],
                    issue["number"],
                    issue["title"],
                    parse_time(issue["updatedAt"]),
                    repo.get("score"),
                )
            )
    return free, listed


def prune(index: Index, listed: set[str], store: Store | None) -> list[str]:
    """Removes briefs for issues the catalogue no longer lists. Claimed issues stay listed.

    With no store (a dry run) only the in-memory index changes.
    """
    gone = [k for k in index.briefs if k not in listed]
    gone_pages = [k for k in index.keyword if k not in listed]
    total, dropping = len(index.briefs) + len(index.keyword), len(gone) + len(gone_pages)
    if total >= 10 and dropping > MAX_PRUNE_SHARE * total:
        # An empty or cut-off catalogue would otherwise delete days of briefs, and the
        # quota to rebuild them. Real churn is a few closed issues per sync.
        raise SuspectCatalogue(f"it would delete {dropping} of {total} pages")
    for k in gone:
        entry = index.briefs.pop(k)
        if entry.path and store is not None:
            store.delete(entry.path)
    for k in gone_pages:
        page = index.keyword.pop(k)
        if store is not None:
            store.delete(page.path)
        gone.append(k)
    return gone


def kind_of(issue: Issue, entry: Entry | None, prompt: str, now: datetime) -> str | None:
    """Why this issue needs a (new) brief, or None when the stored one is still good."""
    if entry is None:
        return "new"
    if entry.prompt_version != prompt:
        return "prompt"
    if entry.status == "failed":
        if entry.attempts < MAX_ATTEMPTS and now - entry.created_at >= RETRY_AFTER:
            return "retry"
        return None
    return None


def changed(entry: Entry | KeywordEntry, head: str, blobs: dict[str, str | None]) -> bool:
    """True when a file the page cites is different (or gone) at the new head."""
    if isinstance(entry, Entry) and entry.status != "ok":
        return False
    if entry.commit_sha == head:
        return False
    return any(blobs.get(path) != oid for path, oid in entry.blobs.items())


def tier_rank(score: float | None) -> int:
    """Welcoming repos first: a brief there is most likely to end in a merged PR."""
    if score is None:
        return 1
    return 0 if score >= 60 else 1 if score >= 35 else 2


def plan(
    issues: list[Issue],
    index: Index,
    prompt: str,
    now: datetime,
    stale: set[str],
    max_new: int,
    per_repo: int,
) -> list[Job]:
    jobs = []
    for issue in issues:
        kind = "code changed" if issue.key in stale else None
        kind = kind or kind_of(issue, index.briefs.get(issue.key), prompt, now)
        if kind:
            jobs.append(Job(issue, kind))
    jobs.sort(
        key=lambda j: (
            KIND_ORDER[j.kind],
            tier_rank(j.issue.score),
            -(j.issue.score or 0),
            -j.issue.updated_at.timestamp(),
            j.issue.key,
        )
    )
    picked: list[Job] = []
    per: Counter[str] = Counter()
    for job in jobs:
        if len(picked) == max_new:
            break
        if per[job.issue.repo] < per_repo:
            picked.append(job)
            per[job.issue.repo] += 1
    return picked


def to_stored(
    issue: Issue, text: IssueText, head: str, root: Path, files: dict[str, str], result: BriefResult
) -> StoredBrief:
    assert result.brief is not None and result.llm is not None
    stored = [
        StoredFile(
            path=f.path,
            role=f.role,
            start_line=f.start_line,
            end_line=f.end_line,
            why=f.why,
            blob_oid=blob_oid((root / f.path).read_bytes()),
            snippet=snippet(files[f.path], f.start_line, f.end_line),
        )
        for f in result.brief.files
    ]
    return StoredBrief(
        repo=issue.repo,
        issue=issue.number,
        title=text.title,
        commit_sha=head,
        prompt_version=result.prompt_version,
        provider=result.llm.provider,
        model=result.llm.model,
        created_at=datetime.now(UTC),
        issue_updated_at=text.updated_at,
        summary=result.brief.summary,
        files=stored,
        flow=result.brief.flow,
        steps=result.brief.steps,
    )


def to_keyword(issue: Issue, text: IssueText, head: str, root: Path, files: dict[str, str]):
    picks = keyword_picks(files, f"{text.title}\n{text.body[:MAX_BODY_CHARS]}")
    if not picks:
        return None
    return StoredKeyword(
        repo=issue.repo,
        issue=issue.number,
        title=text.title,
        commit_sha=head,
        created_at=datetime.now(UTC),
        files=[
            KeywordFile(
                path=p.path,
                start_line=p.start_line,
                end_line=p.end_line,
                terms=p.terms,
                blob_oid=blob_oid((root / p.path).read_bytes()),
                snippet=snippet(files[p.path], p.start_line, p.end_line),
            )
            for p in picks
        ],
    )


KEYWORD_MISS_DAYS = 7


def keyword_plan(
    issues: list[Issue], index: Index, stale: set[str], max_repos: int, now: datetime
) -> dict[str, list[Issue]]:
    """Free issues with no full tour whose keyword page is missing or cites changed code,
    grouped by repo, best repos first. Every such issue of a chosen repo is done at once,
    since the repo download is the expensive part. Recent misses are left out."""
    shown = {k for k, e in index.briefs.items() if e.path}
    cutoff = now - timedelta(days=KEYWORD_MISS_DAYS)
    missed = {k for k, at in index.keyword_misses.items() if at > cutoff}
    needed = [
        i
        for i in issues
        if i.key not in shown
        and i.key not in missed
        and i.repo not in missed
        and (i.key not in index.keyword or i.key in stale)
    ]
    needed.sort(key=lambda i: (tier_rank(i.score), -(i.score or 0), i.repo))
    grouped: dict[str, list[Issue]] = {}
    for issue in needed:
        if issue.repo in grouped or len(grouped) < max_repos:
            grouped.setdefault(issue.repo, []).append(issue)
    return grouped


@dataclass
class Report:
    built: int = 0
    failed: int = 0
    skipped: int = 0
    pruned: int = 0
    keyword: int = 0
    stopped: str | None = None
    lines: list[str] = field(default_factory=list)

    def log(self, line: str) -> None:
        print(line, flush=True)
        self.lines.append(line)


def run(
    llm: LlmClient,
    source: Source,
    store: Store,
    catalog: dict,
    max_new: int,
    per_repo: int,
    deadline: float,
    dry_run: bool = False,
    now: datetime | None = None,
    keyword_repos: int = 0,
) -> Report:
    now = now or datetime.now(UTC)
    report = Report()
    index = store.load_index()
    issues, listed = catalogue_issues(catalog)
    report.pruned = len(prune(index, listed, None if dry_run else store))

    heads: dict[str, str] = {}
    stale: set[str] = set()  # full tours that cite changed code
    stale_keyword: set[str] = set()
    by_repo: dict[str, list[tuple[str, Entry | KeywordEntry]]] = defaultdict(list)
    for k, entry in [*index.briefs.items(), *index.keyword.items()]:
        if isinstance(entry, KeywordEntry) or entry.status == "ok":
            by_repo[k.rsplit("#", 1)[0]].append((k, entry))
    for repo, entries in sorted(by_repo.items()):
        try:
            head, blobs = source.head(repo, {p for _, e in entries for p in e.blobs})
        except Exception as error:  # noqa: BLE001 - one bad repo must not stop the run
            report.log(f"{repo}: could not check for code changes ({type(error).__name__})")
            continue
        heads[repo] = head
        for k, e in entries:
            if changed(e, head, blobs):
                (stale_keyword if isinstance(e, KeywordEntry) else stale).add(k)

    jobs = plan(issues, index, PROMPT_VERSION, now, stale, max_new, per_repo)
    report.log(
        f"{len(issues)} free issues, {len(index.briefs)} stored, {len(stale)} cite changed code, "
        f"{report.pruned} pruned; this run: {len(jobs)} jobs "
        f"({', '.join(f'{k} {v}' for k, v in Counter(j.kind for j in jobs).items()) or 'none'})"
    )
    if dry_run:
        for job in jobs:
            report.log(f"  would build {job.issue.key} ({job.kind})")
        pages = keyword_plan(issues, index, stale_keyword, keyword_repos, now)
        report.log(
            f"  would write {sum(map(len, pages.values()))} keyword pages in {len(pages)} repos"
        )
        return report

    llm_failures = 0
    grouped: dict[str, list[Job]] = defaultdict(list)
    for job in jobs:
        grouped[job.issue.repo].append(job)
    for repo, repo_jobs in grouped.items():
        if report.stopped:
            break
        try:
            texts = source.issues(repo, [j.issue.number for j in repo_jobs])
            head = heads.get(repo) or source.head(repo, [])[0]
            root = source.checkout(repo, head)
        except Exception as error:  # noqa: BLE001 - one bad repo must not stop the run
            report.skipped += len(repo_jobs)
            report.log(f"{repo}: skipped, could not fetch ({type(error).__name__})")
            continue
        files = read_sources(root)
        for job in repo_jobs:
            if time.monotonic() > deadline:
                report.stopped = "time limit"
                break
            text = texts.get(job.issue.number)
            if text is None or not text.open:
                report.skipped += 1
                report.log(f"{job.issue.key}: skipped, closed or not found")
                continue
            result = make_brief(llm, text.title, text.body[:MAX_BODY_CHARS], files)
            entry = Entry(
                status="ok",
                prompt_version=result.prompt_version,
                commit_sha=head,
                issue_updated_at=text.updated_at,
                created_at=datetime.now(UTC),
            )
            if result.brief is not None:
                llm_failures = 0
                stored = to_stored(job.issue, text, head, root, files, result)
                entry.path = store.save_brief(stored)
                entry.blobs = {f.path: f.blob_oid for f in stored.files}
                page = index.keyword.pop(job.issue.key, None)
                if page:  # the full tour replaces the keyword page
                    store.delete(page.path)
                report.built += 1
                report.log(f"{job.issue.key}: built ({job.kind}, {result.llm.provider})")
            elif result.error and result.error.startswith("llm:"):
                # Provider trouble says nothing about the issue: no entry, try next run.
                llm_failures += 1
                report.skipped += 1
                report.log(f"{job.issue.key}: skipped, {result.error}")
                if llm_failures >= MAX_LLM_FAILURES:
                    report.stopped = "LLM providers unavailable"
                    break
                continue
            else:
                llm_failures = 0  # the provider answered; the brief was just not good enough
                old = index.briefs.get(job.issue.key)
                again = (
                    old is not None
                    and old.status == "failed"
                    and old.prompt_version == entry.prompt_version
                )
                entry.status = "failed"
                entry.reason = result.error
                entry.attempts = (old.attempts if again and old else 0) + 1
                if old and old.path:
                    # A good older brief stays shown until a new one replaces it. Retries
                    # are then limited like any failed brief, so a failing rebuild cannot
                    # spend the quota run after run.
                    entry.path, entry.blobs, entry.commit_sha = old.path, old.blobs, old.commit_sha
                report.failed += 1
                report.log(f"{job.issue.key}: dropped, {result.error}")
            index.briefs[job.issue.key] = entry
            index.generated_at = datetime.now(UTC)
            store.save_index(index)  # after every brief, so a killed run keeps its work
    if keyword_repos and report.stopped != "time limit":
        write_keyword_pages(
            source, store, index, issues, heads, stale_keyword, keyword_repos, deadline, report, now
        )
    index.generated_at = datetime.now(UTC)
    store.save_index(index)
    report.log(
        f"built {report.built}, dropped {report.failed}, skipped {report.skipped}, "
        f"keyword pages {report.keyword}, pruned {report.pruned}"
        + (f"; stopped early: {report.stopped}" if report.stopped else "")
    )
    return report


def write_keyword_pages(
    source: Source,
    store: Store,
    index: Index,
    issues: list[Issue],
    heads: dict[str, str],
    stale: set[str],
    max_repos: int,
    deadline: float,
    report: Report,
    now: datetime,
) -> None:
    """Keyword pages need no LLM, so they run even when providers are down."""
    index.keyword_misses = {
        k: at
        for k, at in index.keyword_misses.items()
        if at > now - timedelta(days=KEYWORD_MISS_DAYS)
    }
    for repo, repo_issues in keyword_plan(issues, index, stale, max_repos, now).items():
        if time.monotonic() > deadline:
            report.stopped = "time limit"
            return
        try:
            texts = source.issues(repo, [i.number for i in repo_issues])
            head = heads.get(repo) or source.head(repo, [])[0]
            root = source.checkout(repo, head)
        except Exception as error:  # noqa: BLE001 - one bad repo must not stop the run
            index.keyword_misses[repo] = now
            report.log(f"{repo}: keyword pages skipped, could not fetch ({type(error).__name__})")
            continue
        files = read_sources(root)
        if not files:
            index.keyword_misses[repo] = now
            continue
        written = 0
        for issue in repo_issues:
            text = texts.get(issue.number)
            if text is None or not text.open:
                continue
            page = to_keyword(issue, text, head, root, files)
            if page is None:
                index.keyword_misses[issue.key] = now
                continue
            index.keyword[issue.key] = KeywordEntry(
                path=store.save_keyword(page),
                commit_sha=head,
                created_at=page.created_at,
                blobs={f.path: f.blob_oid for f in page.files},
            )
            report.keyword += 1
            written += 1
        index.generated_at = datetime.now(UTC)
        store.save_index(index)
        report.log(f"{repo}: {written} keyword pages")


HEAD_QUERY = """
query($owner: String!, $name: String!%s) {
  repository(owner: $owner, name: $name) {
    defaultBranchRef { target { oid } }
    %s
  }
}
"""

ISSUES_QUERY = """
query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    %s
  }
}
"""


class GitHubSource:
    """Reads GitHub with the job's token. Paths go in as variables, never into query text."""

    def __init__(self, http: httpx.Client, max_download_seconds: float = 180):
        self.http = http
        self.max_download_seconds = max_download_seconds

    def _query(self, query: str, variables: dict) -> dict:
        data = graphql(self.http, query, variables)
        if not data or not data.get("repository"):
            raise httpx.HTTPError("repository not found or API unavailable")
        return data["repository"]

    def head(self, repo: str, paths: Iterable[str]) -> tuple[str, dict[str, str | None]]:
        owner, name = repo.split("/")
        paths = sorted(paths)
        params = "".join(f", $e{i}: String!" for i in range(len(paths)))
        fields = "\n".join(f"f{i}: object(expression: $e{i}) {{ oid }}" for i in range(len(paths)))
        variables = {"owner": owner, "name": name}
        variables |= {f"e{i}": f"HEAD:{p}" for i, p in enumerate(paths)}
        data = self._query(HEAD_QUERY % (params, fields), variables)
        head = data["defaultBranchRef"]["target"]["oid"]
        blobs = {p: (data.get(f"f{i}") or {}).get("oid") for i, p in enumerate(paths)}
        return head, blobs

    def issues(self, repo: str, numbers: Iterable[int]) -> dict[int, IssueText]:
        owner, name = repo.split("/")
        numbers = [int(n) for n in numbers]  # ints only, so the query text stays safe
        fields = "\n".join(
            f"i{n}: issue(number: {n}) {{ title body updatedAt state }}" for n in numbers
        )
        data = self._query(ISSUES_QUERY % fields, {"owner": owner, "name": name})
        texts = {}
        for n in numbers:
            issue = data.get(f"i{n}")
            if issue:
                texts[n] = IssueText(
                    issue["title"],
                    issue["body"] or "",
                    parse_time(issue["updatedAt"]),
                    issue["state"] == "OPEN",
                )
        return texts

    def checkout(self, repo: str, sha: str) -> Path:
        return checkout(self.http, repo, sha, self.max_download_seconds)


def main() -> None:
    parser = argparse.ArgumentParser(prog="python -m firstmerge_ai.brief.batch")
    parser.add_argument("--catalog", type=Path, required=True, help="exported catalog.json")
    parser.add_argument("--store", type=Path, required=True, help="brief store folder")
    parser.add_argument("--max-new", type=int, default=15, help="briefs to build in this run")
    parser.add_argument("--per-repo", type=int, default=3, help="most briefs per repo per run")
    parser.add_argument("--max-minutes", type=float, default=40)
    parser.add_argument(
        "--keyword-repos", type=int, default=20, help="repos to write keyword pages for per run"
    )
    parser.add_argument("--dry-run", action="store_true", help="plan only: no LLM, no writes")
    args = parser.parse_args()

    load_local_env()
    catalog = json.loads(args.catalog.read_text())
    if not catalog.get("repos"):
        sys.exit("The catalogue lists no repos; refusing to run on it.")
    llm = LlmClient()
    if not llm.chain and not args.dry_run:
        sys.exit("No LLM provider is configured. Set GROQ_API_KEY or GEMINI_API_KEY.")
    with client("firstmerge-briefs", timeout=120) as http:
        try:
            report = run(
                llm,
                GitHubSource(http),
                Store(args.store),
                catalog,
                args.max_new,
                args.per_repo,
                time.monotonic() + args.max_minutes * 60,
                args.dry_run,
                keyword_repos=args.keyword_repos,
            )
        except SuspectCatalogue as error:
            sys.exit(f"Stopped before changing the store: the catalogue looks broken ({error}).")
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a") as handle:
            handle.write("## Briefs\n\n" + "\n".join(f"- {line}" for line in report.lines))
            handle.write("\n")


if __name__ == "__main__":
    main()
