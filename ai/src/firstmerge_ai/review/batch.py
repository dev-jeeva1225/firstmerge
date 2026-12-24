"""The review explainer job, run from the Actions sync pipeline (D22, D24).

1. Read tracked PRs that are open, or merged or closed in the last week, with their reviews
   and the explanations already stored.
2. Pick reviews with text that have no explanation, whose text changed since, or whose last
   attempt failed more than a day ago (at most `MAX_ATTEMPTS` tries). Newest reviews first.
3. Explain each one; store it as `ok`, or as `failed` when the reply broke a rule.
An LLM outage stores nothing: the review is picked again next run.

Usage:
    uv run python -m firstmerge_ai.review.batch --max-new 20 [--dry-run]
The database comes from FIRSTMERGE_DB_URL, or from NEON_JDBC_URL with NEON_USERNAME and
NEON_PASSWORD (the secrets the sync job uses). Neither is ever printed.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Protocol

from pydantic import ValidationError

from firstmerge_ai.llm import LlmClient, load_local_env
from firstmerge_ai.prompts import REVIEW_PROMPT_VERSION
from firstmerge_ai.review.explain import explain
from firstmerge_ai.review.schema import Review

MAX_ATTEMPTS = 2
RETRY_AFTER = timedelta(days=1)
MAX_LLM_FAILURES = 2  # provider failures in a row before the run stops early
RECENT = timedelta(days=7)  # merged or closed PRs still get their last reviews explained


@dataclass(frozen=True)
class Stored:
    content_hash: str
    status: str
    attempts: int
    created_at: datetime


@dataclass
class TrackedReviews:
    pr_id: int
    reviews: list[Review]
    stored: dict[str, Stored]  # by review URL


@dataclass(frozen=True)
class Job:
    pr_id: int
    review: Review
    kind: str  # new, edited, retry
    attempts: int  # earlier attempts that count towards MAX_ATTEMPTS


class Store(Protocol):
    def load(self, now: datetime) -> list[TrackedReviews]: ...

    def save(
        self,
        pr_id: int,
        review: Review,
        status: str,
        attempts: int,
        explanation: str | None,
        version: str,
        now: datetime,
    ) -> None: ...


def job_for(pr_id: int, review: Review, stored: Stored | None, now: datetime) -> Job | None:
    if not review.has_text():
        return None  # an approval with no words needs no explanation
    if stored is None:
        return Job(pr_id, review, "new", 0)
    if stored.content_hash != review.content_hash():
        return Job(pr_id, review, "edited", 0)
    if (
        stored.status == "failed"
        and stored.attempts < MAX_ATTEMPTS
        and now - stored.created_at >= RETRY_AFTER
    ):
        return Job(pr_id, review, "retry", stored.attempts)
    return None


def plan(prs: list[TrackedReviews], now: datetime, max_new: int) -> list[Job]:
    jobs = [
        job
        for pr in prs
        for review in pr.reviews
        if (job := job_for(pr.pr_id, review, pr.stored.get(review.url), now))
    ]
    # Retries last; then the newest review first, since that is the one the newcomer is
    # waiting on. The URL keeps the order stable.
    jobs.sort(key=lambda j: (j.kind == "retry", _neg_time(j.review.at), j.review.url))
    return jobs[:max_new]


@dataclass
class Report:
    explained: int = 0
    failed: int = 0
    skipped: int = 0
    stopped: str | None = None
    lines: list[str] = field(default_factory=list)

    def log(self, line: str) -> None:
        self.lines.append(line)
        print(line, flush=True)


def run(
    store: Store,
    llm: LlmClient,
    now: datetime,
    max_new: int,
    dry_run: bool = False,
    max_minutes: float = 20,
) -> Report:
    report = Report()
    jobs = plan(store.load(now), now, max_new)
    report.log(f"{len(jobs)} review(s) to explain with {REVIEW_PROMPT_VERSION}")
    if dry_run:
        for job in jobs:
            report.log(f"would explain ({job.kind}) {job.review.url}")
        return report
    deadline = time.monotonic() + max_minutes * 60
    llm_failures = 0
    for job in jobs:
        if time.monotonic() > deadline:
            report.stopped = "time limit"
            break
        result = explain(llm, job.review)
        if result.error and result.error.startswith("llm:"):
            report.skipped += 1
            llm_failures += 1
            report.log(f"{job.review.url}: skipped, {result.error}")
            if llm_failures >= MAX_LLM_FAILURES:
                report.stopped = "LLM providers failing"
                break
            continue
        llm_failures = 0
        attempts = job.attempts + 1
        if result.explanation is None:
            store.save(job.pr_id, job.review, "failed", attempts, None, result.prompt_version, now)
            report.failed += 1
            report.log(f"{job.review.url}: dropped, {result.error}")
        else:
            body = result.explanation.model_dump_json()
            store.save(job.pr_id, job.review, "ok", attempts, body, result.prompt_version, now)
            report.explained += 1
            report.log(f"{job.review.url}: explained")
    report.log(
        f"explained {report.explained}, dropped {report.failed}, skipped {report.skipped}"
        + (f", stopped early: {report.stopped}" if report.stopped else "")
    )
    return report


class PostgresStore:
    """The `review_explanation` table (Flyway V5, owned by the API). This job writes only it."""

    def __init__(self, conninfo: str, user: str | None = None, password: str | None = None):
        import psycopg  # imported here so tests and the evals never need a database driver

        self.conn = psycopg.connect(
            conninfo, user=user, password=password, autocommit=True, connect_timeout=30
        )
        self.errors = psycopg.errors

    def load(self, now: datetime) -> list[TrackedReviews]:
        rows = self.conn.execute(
            """
            SELECT p.id, p.reviews::text,
                   coalesce((SELECT json_agg(json_build_object(
                                 'url', e.review_url, 'hash', e.content_hash, 'status', e.status,
                                 'attempts', e.attempts, 'created_at', e.created_at))
                             FROM review_explanation e WHERE e.tracked_pr_id = p.id), '[]')::text
            FROM tracked_pr p
            WHERE p.reviews <> '[]'::jsonb
              AND (p.state = 'OPEN' OR coalesce(p.merged_at, p.closed_at) > %s)
            """,
            (now - RECENT,),
        ).fetchall()
        prs = []
        for pr_id, reviews, stored in rows:
            try:
                parsed = [Review.model_validate(r) for r in json.loads(reviews)]
            except ValidationError:
                print(f"tracked PR {pr_id}: unreadable reviews, skipped", flush=True)
                continue
            known = {
                s["url"]: Stored(
                    s["hash"], s["status"], s["attempts"], datetime.fromisoformat(s["created_at"])
                )
                for s in json.loads(stored)
            }
            prs.append(TrackedReviews(pr_id, parsed, known))
        return prs

    def save(self, pr_id, review, status, attempts, explanation, version, now) -> None:
        try:
            self.conn.execute(
                """
                INSERT INTO review_explanation (tracked_pr_id, review_url, content_hash,
                    prompt_version, status, attempts, explanation, created_at)
                VALUES (%s, %s, %s, %s, %s, %s, %s::jsonb, %s)
                ON CONFLICT (tracked_pr_id, review_url) DO UPDATE SET
                    content_hash = EXCLUDED.content_hash, prompt_version = EXCLUDED.prompt_version,
                    status = EXCLUDED.status, attempts = EXCLUDED.attempts,
                    explanation = EXCLUDED.explanation, created_at = EXCLUDED.created_at
                """,
                (pr_id, review.url, review.content_hash(), version, status, attempts)
                + (explanation, now),
            )
        except self.errors.ForeignKeyViolation:
            pass  # the user stopped tracking this PR during the run


def connect() -> PostgresStore:
    url = os.environ.get("FIRSTMERGE_DB_URL")
    if url:
        return PostgresStore(url)
    jdbc = os.environ.get("NEON_JDBC_URL", "")
    if not jdbc.startswith("jdbc:postgresql://"):
        sys.exit("Set FIRSTMERGE_DB_URL, or NEON_JDBC_URL with NEON_USERNAME and NEON_PASSWORD.")
    return PostgresStore(
        jdbc.removeprefix("jdbc:"), os.environ.get("NEON_USERNAME"), os.environ.get("NEON_PASSWORD")
    )


def _neg_time(at: str | None) -> float:
    if not at:
        return 0.0
    return -datetime.fromisoformat(at.replace("Z", "+00:00")).timestamp()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--max-new", type=int, default=20, help="most reviews to explain per run")
    parser.add_argument("--max-minutes", type=float, default=20)
    parser.add_argument("--dry-run", action="store_true", help="plan only, no LLM calls or writes")
    args = parser.parse_args()
    load_local_env()
    now = datetime.now(UTC)
    report = run(connect(), LlmClient(), now, args.max_new, args.dry_run, args.max_minutes)
    if report.stopped == "LLM providers failing" and report.explained == 0:
        sys.exit(1)


if __name__ == "__main__":
    main()
