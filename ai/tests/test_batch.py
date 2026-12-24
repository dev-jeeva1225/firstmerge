"""The brief batch job, with a fake GitHub and a fake LLM. No network."""

import json
import subprocess
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
import pytest
from test_brief import BODY, FILES, TITLE, good_brief

from firstmerge_ai.brief.batch import (
    Issue,
    IssueText,
    catalogue_issues,
    changed,
    kind_of,
    plan,
    run,
)
from firstmerge_ai.brief.store import Entry, Index, Store, blob_oid, snippet
from firstmerge_ai.llm import Budget, LlmClient, Provider
from firstmerge_ai.prompts import PROMPT_VERSION

NOW = datetime(2026, 12, 24, tzinfo=UTC)
HEAD = "a" * 40


def catalog(*repos: dict) -> dict:
    return {"schemaVersion": 1, "repos": list(repos)}


def repo(name: str, score: float | None, *issues: dict, closed: bool = False) -> dict:
    return {"fullName": name, "score": score, "closedToOutsiders": closed, "issues": list(issues)}


def issue(number: int, claimed: bool = False, updated: str = "2026-12-20T10:00:00Z") -> dict:
    return {"number": number, "title": f"Issue {number}", "claimed": claimed, "updatedAt": updated}


def entry(**over) -> Entry:
    values = dict(
        status="ok",
        prompt_version=PROMPT_VERSION,
        commit_sha=HEAD,
        issue_updated_at=NOW - timedelta(days=3),
        created_at=NOW - timedelta(days=2),
        path="x.json",
        blobs={"src/acme/UploadQueue.java": "old"},
    )
    values.update(over)
    return Entry(**values)


class FakeSource:
    def __init__(self, root: Path, head: str = HEAD, blobs: dict | None = None):
        self.root, self.sha, self.blobs = root, head, blobs or {}
        self.checkouts: list[str] = []

    def head(self, repo, paths):
        return self.sha, {p: self.blobs.get(p) for p in paths}

    def issues(self, repo, numbers):
        return {n: IssueText(TITLE, BODY, NOW, True) for n in numbers}

    def checkout(self, repo, sha):
        self.checkouts.append(repo)
        return self.root


@pytest.fixture
def source(tmp_path) -> FakeSource:
    root = tmp_path / "src"
    for path, text in FILES.items():
        (root / path).parent.mkdir(parents=True, exist_ok=True)
        (root / path).write_text(text)
    return FakeSource(root)


def llm_replying(tmp_path, *replies: str) -> tuple[LlmClient, list]:
    calls: list = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        text = replies[min(len(calls), len(replies)) - 1]
        if text == "500":
            return httpx.Response(500)
        body = {
            "model": "m",
            "choices": [{"message": {"content": text}, "finish_reason": "stop"}],
            "usage": {"prompt_tokens": 10, "completion_tokens": 5},
        }
        return httpx.Response(200, json=body)

    llm = LlmClient(
        [Provider("fake", "https://fake.test/v1", "m", None, 100)],
        budget=Budget(tmp_path / "budget.json"),
        transport=httpx.MockTransport(handler),
        retry_wait=0,
        rate_wait=0,
    )
    return llm, calls


def later() -> float:
    return time.monotonic() + 600


class TestPlanning:
    def test_only_unclaimed_issues_in_open_repos_need_briefs(self):
        free, listed = catalogue_issues(
            catalog(
                repo("a/open", 70, issue(1), issue(2, claimed=True)),
                repo("b/closed", 90, issue(3), closed=True),
            )
        )
        assert [i.key for i in free] == ["a/open#1"]
        assert listed == {"a/open#1", "a/open#2", "b/closed#3"}

    def test_why_an_issue_needs_a_brief(self):
        i = Issue("a/b", 1, "t", NOW, 70)
        assert kind_of(i, None, PROMPT_VERSION, NOW) == "new"
        assert kind_of(i, entry(), PROMPT_VERSION, NOW) is None
        assert kind_of(i, entry(prompt_version="brief-v1"), PROMPT_VERSION, NOW) == "prompt"
        failed = entry(status="failed", attempts=1, path=None)
        assert kind_of(i, failed, PROMPT_VERSION, NOW) == "retry"
        assert kind_of(i, entry(status="failed", attempts=2), PROMPT_VERSION, NOW) is None
        recent = entry(status="failed", attempts=1, created_at=NOW - timedelta(hours=2))
        assert kind_of(i, recent, PROMPT_VERSION, NOW) is None

    def test_a_brief_is_stale_only_when_a_cited_file_changed(self):
        e = entry(commit_sha="b" * 40)
        assert not changed(e, HEAD, {"src/acme/UploadQueue.java": "old"})
        assert changed(e, HEAD, {"src/acme/UploadQueue.java": "new"})
        assert changed(e, HEAD, {"src/acme/UploadQueue.java": None})  # file deleted
        assert not changed(entry(), HEAD, {"src/acme/UploadQueue.java": "new"})  # same commit

    def test_order_is_stale_then_new_welcoming_first_and_capped_per_repo(self):
        issues = [
            Issue("cold/r", 1, "t", NOW, 20),
            Issue("warm/r", 1, "t", NOW, 80),
            Issue("warm/r", 2, "t", NOW - timedelta(days=1), 80),
            Issue("warm/r", 3, "t", NOW - timedelta(days=2), 80),
            Issue("mid/r", 1, "t", NOW, 50),
        ]
        index = Index(briefs={"cold/r#1": entry()})
        jobs = plan(issues, index, PROMPT_VERSION, NOW, {"cold/r#1"}, max_new=4, per_repo=2)
        assert [(j.issue.key, j.kind) for j in jobs] == [
            ("cold/r#1", "code changed"),
            ("warm/r#1", "new"),
            ("warm/r#2", "new"),
            ("mid/r#1", "new"),
        ]


class TestStore:
    def test_blob_oid_matches_git(self, tmp_path):
        path = tmp_path / "f.txt"
        path.write_bytes(b"hello\nworld\n")
        git = subprocess.run(["git", "hash-object", str(path)], capture_output=True, text=True)
        assert blob_oid(path.read_bytes()) == git.stdout.strip()

    def test_snippet_is_the_cited_lines_with_a_cap(self):
        text = "\n".join(f"line {n}" for n in range(1, 301))
        assert snippet(text, 3, 5) == ["line 3", "line 4", "line 5"]
        assert len(snippet(text, 1, 200)) == 80


class TestRun:
    def test_builds_a_validated_brief_with_snippets_and_blob_ids(self, tmp_path, source):
        store = Store(tmp_path / "store")
        llm, calls = llm_replying(tmp_path, json.dumps(good_brief()))
        report = run(llm, source, store, catalog(repo("a/b", 70, issue(7))), 5, 3, later(), now=NOW)
        assert (report.built, report.failed) == (1, 0)
        index = json.loads((tmp_path / "store/index.json").read_text())
        stored = index["briefs"]["a/b#7"]
        assert stored["status"] == "ok" and stored["path"] == "a__b/7.json"
        brief = json.loads((tmp_path / "store/a__b/7.json").read_text())
        cited = brief["files"][0]
        assert brief["commitSha"] == HEAD and brief["promptVersion"] == PROMPT_VERSION
        assert cited["snippet"][0].strip() == "public Item next() {"
        assert cited["blobOid"] == blob_oid(FILES["src/acme/UploadQueue.java"].encode())
        assert stored["blobs"] == {"src/acme/UploadQueue.java": cited["blobOid"]}
        ready = json.loads((tmp_path / "store/ready.json").read_text())
        assert ready["briefs"] == ["a/b#7"]

    def test_a_second_run_with_nothing_changed_makes_no_calls(self, tmp_path, source):
        store = Store(tmp_path / "store")
        llm, calls = llm_replying(tmp_path, json.dumps(good_brief()))
        cat = catalog(repo("a/b", 70, issue(7)))
        run(llm, source, store, cat, 5, 3, later(), now=NOW)
        source.blobs = {
            "src/acme/UploadQueue.java": blob_oid(FILES["src/acme/UploadQueue.java"].encode())
        }
        source.sha = "c" * 40  # the branch moved, but not the cited file
        report = run(llm, source, store, cat, 5, 3, later(), now=NOW)
        assert len(calls) == 1 and report.built == 0

    def test_a_changed_cited_file_triggers_a_rebuild(self, tmp_path, source):
        store = Store(tmp_path / "store")
        llm, calls = llm_replying(tmp_path, json.dumps(good_brief()))
        cat = catalog(repo("a/b", 70, issue(7)))
        run(llm, source, store, cat, 5, 3, later(), now=NOW)
        source.sha, source.blobs = "c" * 40, {"src/acme/UploadQueue.java": "something else"}
        report = run(llm, source, store, cat, 5, 3, later(), now=NOW)
        assert len(calls) == 2 and report.built == 1
        assert "1 cite changed code" in report.lines[0]

    def test_an_invalid_brief_is_recorded_as_failed_and_never_stored(self, tmp_path, source):
        store = Store(tmp_path / "store")
        patch = json.dumps(good_brief(steps=["```\nreturn null;\n```"]))
        llm, _ = llm_replying(tmp_path, patch)
        report = run(llm, source, store, catalog(repo("a/b", 70, issue(7))), 5, 3, later(), now=NOW)
        stored = store.load_index().briefs["a/b#7"]
        assert report.failed == 1 and stored.status == "failed" and stored.attempts == 1
        assert stored.path is None and not (tmp_path / "store/a__b/7.json").exists()

    def test_provider_outages_record_nothing_and_stop_the_run(self, tmp_path, source):
        store = Store(tmp_path / "store")
        llm, calls = llm_replying(tmp_path, "500")
        cat = catalog(repo("a/b", 70, issue(1), issue(2), issue(3)))
        report = run(llm, source, store, cat, 5, 3, later(), now=NOW)
        assert report.stopped == "LLM providers unavailable"
        assert store.load_index().briefs == {}  # tried again next run, not marked failed
        assert report.skipped == 2

    def test_issues_that_left_the_catalogue_are_pruned(self, tmp_path, source):
        store = Store(tmp_path / "store")
        llm, _ = llm_replying(tmp_path, json.dumps(good_brief()))
        run(llm, source, store, catalog(repo("a/b", 70, issue(7))), 5, 3, later(), now=NOW)
        report = run(llm, source, store, catalog(repo("a/b", 70)), 5, 3, later(), now=NOW)
        assert report.pruned == 1 and store.load_index().briefs == {}
        assert not (tmp_path / "store/a__b/7.json").exists()

    def test_dry_run_plans_without_calls_or_writes(self, tmp_path, source):
        store = Store(tmp_path / "store")
        llm, calls = llm_replying(tmp_path, json.dumps(good_brief()))
        cat = catalog(repo("a/b", 70, issue(7)))
        report = run(llm, source, store, cat, 5, 3, later(), dry_run=True, now=NOW)
        assert calls == [] and not (tmp_path / "store").exists()
        assert "would build a/b#7 (new)" in "\n".join(report.lines)


def test_a_catalogue_that_drops_most_briefs_is_refused(tmp_path):
    from firstmerge_ai.brief.batch import SuspectCatalogue, prune

    index = Index(briefs={f"a/b#{n}": entry() for n in range(10)})
    with pytest.raises(SuspectCatalogue):
        prune(index, {"a/b#1", "a/b#2"}, None)
    assert len(index.briefs) == 10  # nothing removed
    assert prune(index, {f"a/b#{n}" for n in range(1, 10)}, None) == ["a/b#0"]


class TestKeywordPages:
    def test_picks_files_that_share_the_issues_words_with_a_window_around_them(self):
        from firstmerge_ai.brief.keyword import keyword_picks

        picks = keyword_picks(FILES, f"{TITLE}\n{BODY}")
        assert picks[0].path == "src/acme/UploadQueue.java"
        assert {"upload", "queue"} <= set(picks[0].terms)
        assert picks[0].start_line <= 7 <= picks[0].end_line  # the line that crashes

    def test_every_free_issue_gets_a_page_and_a_full_tour_replaces_it(self, tmp_path, source):
        store = Store(tmp_path / "store")
        llm, calls = llm_replying(tmp_path, "500")  # providers down: keyword pages still work
        cat = catalog(repo("a/b", 70, issue(7), issue(8)))
        report = run(llm, source, store, cat, 5, 3, later(), now=NOW, keyword_repos=5)
        assert report.keyword == 2
        page = json.loads((tmp_path / "store/keyword/a__b/7.json").read_text())
        assert page["kind"] == "keyword" and page["files"][0]["path"] == "src/acme/UploadQueue.java"
        assert page["files"][0]["blobOid"] == blob_oid(FILES["src/acme/UploadQueue.java"].encode())
        ready = json.loads((tmp_path / "store/ready.json").read_text())
        assert ready["briefs"] == [] and ready["keyword"] == ["a/b#7", "a/b#8"]

        llm, _ = llm_replying(tmp_path, json.dumps(good_brief()))
        run(llm, source, store, catalog(repo("a/b", 70, issue(7))), 1, 3, later(), now=NOW)
        ready = json.loads((tmp_path / "store/ready.json").read_text())
        assert ready == {**ready, "briefs": ["a/b#7"], "keyword": []}  # #8 left the catalogue
        assert not (tmp_path / "store/keyword/a__b/7.json").exists()

    def test_a_page_is_rewritten_only_when_its_code_changes(self, tmp_path, source):
        store = Store(tmp_path / "store")
        llm, _ = llm_replying(tmp_path, "500")
        cat = catalog(repo("a/b", 70, issue(7)))
        run(llm, source, store, cat, 0, 3, later(), now=NOW, keyword_repos=5)
        blobs = {p: blob_oid(t.encode()) for p, t in FILES.items()}
        source.sha, source.blobs = "c" * 40, blobs
        assert run(llm, source, store, cat, 0, 3, later(), now=NOW, keyword_repos=5).keyword == 0
        source.blobs = {p: "changed" for p in FILES}
        assert run(llm, source, store, cat, 0, 3, later(), now=NOW, keyword_repos=5).keyword == 1

    def test_the_prune_guard_counts_keyword_pages_too(self):
        from firstmerge_ai.brief.batch import SuspectCatalogue, prune
        from firstmerge_ai.brief.store import KeywordEntry

        page = KeywordEntry(path="keyword/a__b/1.json", commit_sha=HEAD, created_at=NOW)
        index = Index(keyword={f"a/b#{n}": page for n in range(10)})
        with pytest.raises(SuspectCatalogue):
            prune(index, set(), None)
        assert len(index.keyword) == 10

    def test_a_repo_that_fails_to_download_is_left_alone_for_a_week(self, tmp_path, source):
        from datetime import timedelta

        store = Store(tmp_path / "store")
        llm, _ = llm_replying(tmp_path, "500")
        cat = catalog(repo("a/b", 70, issue(7)))

        def fail(repo, sha):
            source.checkouts.append(repo)
            raise TimeoutError

        good, source.checkout = source.checkout, fail
        assert run(llm, source, store, cat, 0, 3, later(), now=NOW, keyword_repos=5).keyword == 0
        source.checkout = good
        assert run(llm, source, store, cat, 0, 3, later(), now=NOW, keyword_repos=5).keyword == 0
        assert source.checkouts == ["a/b"]  # not tried again the next run
        week = NOW + timedelta(days=8)
        assert run(llm, source, store, cat, 0, 3, later(), now=week, keyword_repos=5).keyword == 1
