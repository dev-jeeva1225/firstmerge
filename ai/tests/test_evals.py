import io
import tarfile
from datetime import UTC, datetime

from firstmerge_ai.evals.bm25 import Bm25, tokens
from firstmerge_ai.evals.dataset import case_from_issue, split_of
from firstmerge_ai.evals.files import is_candidate, is_test
from firstmerge_ai.evals.metrics import hit_at, reciprocal_rank, summarise
from firstmerge_ai.evals.source import _Reader, extract_sources, safe_relative

SINCE = datetime(2025, 1, 1, tzinfo=UTC)


def issue(**over) -> dict:
    node = {
        "number": 7,
        "title": "Crash when the upload queue is empty",
        "body": "Opening the uploads screen with no items throws a NullPointerException.",
        "url": "https://github.com/acme/app/issues/7",
        "createdAt": "2026-03-01T00:00:00Z",
        "closedAt": "2026-03-09T00:00:00Z",
        "stateReason": "COMPLETED",
        "labels": {"nodes": [{"name": "good first issue"}]},
        "closedByPullRequestsReferences": {
            "nodes": [
                {
                    "number": 8,
                    "merged": True,
                    "baseRefOid": "abc123",
                    "changedFiles": 4,
                    "files": {
                        "nodes": [
                            {"path": "app/src/main/java/acme/UploadQueue.java", "changeType": "MODIFIED"},
                            {"path": "app/src/main/java/acme/NewHelper.java", "changeType": "ADDED"},
                            {"path": "app/src/test/java/acme/UploadQueueTest.java", "changeType": "MODIFIED"},
                            {"path": "app/src/main/res/values/strings.xml", "changeType": "MODIFIED"},
                        ]
                    },
                }
            ]
        },
    }  # fmt: skip
    node.update(over)
    return node


class TestFiles:
    def test_tests_are_not_candidates(self):
        for path in [
            "src/test/java/a/FooTest.java",
            "pkg/tests/test_foo.py",
            "web/src/foo.test.tsx",
            "foo_test.go",
            "lib/__tests__/x.js",
            "conftest.py",
            "core/src/linting/one_to_one_tests.rs",
        ]:
            assert is_test(path), path
            assert not is_candidate(path), path

    def test_source_files_are_candidates(self):
        assert is_candidate("src/main/java/a/Latest.java")  # "test" inside a word is fine
        assert is_candidate("pkg/contest.py")
        assert is_candidate("web/src/App.tsx")

    def test_vendored_generated_and_non_code_are_not(self):
        for path in ["node_modules/x/index.js", "dist/app.js", "a/b.min.js", "types.d.ts",
                     "proto/foo_pb2.py", "README.md", "res/strings.xml"]:  # fmt: skip
            assert not is_candidate(path), path


class TestCases:
    def test_gold_is_existing_non_test_source_only(self):
        case = case_from_issue("acme/app", ["Java"], issue(), SINCE)
        assert case is not None
        assert case.gold_files == ["app/src/main/java/acme/UploadQueue.java"]
        assert case.base_sha == "abc123"
        assert case.fix_pr == 8
        assert len(case.changed_files) == 4

    def test_rejects_old_unfixed_or_ambiguous_issues(self):
        assert case_from_issue("a/b", [], issue(createdAt="2024-06-01T00:00:00Z"), SINCE) is None
        assert case_from_issue("a/b", [], issue(stateReason="NOT_PLANNED"), SINCE) is None
        assert case_from_issue("a/b", [], issue(body="too short"), SINCE) is None
        no_fix = {
            "nodes": [{**issue()["closedByPullRequestsReferences"]["nodes"][0], "merged": False}]
        }
        assert (
            case_from_issue("a/b", [], issue(closedByPullRequestsReferences=no_fix), SINCE) is None
        )
        pr = issue()["closedByPullRequestsReferences"]["nodes"][0]
        two = {"nodes": [pr, {**pr, "number": 9}]}
        assert case_from_issue("a/b", [], issue(closedByPullRequestsReferences=two), SINCE) is None

    def test_rejects_a_fix_that_only_adds_files(self):
        pr = issue()["closedByPullRequestsReferences"]["nodes"][0]
        only_new = {
            **pr,
            "changedFiles": 1,
            "files": {"nodes": [{"path": "src/New.java", "changeType": "ADDED"}]},
        }
        refs = {"nodes": [only_new]}
        assert case_from_issue("a/b", [], issue(closedByPullRequestsReferences=refs), SINCE) is None

    def test_rejects_a_truncated_file_list(self):
        pr = issue()["closedByPullRequestsReferences"]["nodes"][0]
        refs = {"nodes": [{**pr, "changedFiles": 5}]}  # GitHub returned fewer files than changed
        assert case_from_issue("a/b", [], issue(closedByPullRequestsReferences=refs), SINCE) is None

    def test_split_is_stable_and_by_repo(self):
        assert split_of("acme/app") == split_of("ACME/app")
        names = [f"org/repo{i}" for i in range(400)]
        share = sum(split_of(n) == "holdout" for n in names) / len(names)
        assert 0.25 < share < 0.45


class TestBm25:
    def test_tokens_split_identifiers(self):
        assert {"uploadqueue", "upload", "queue"} <= set(tokens("UploadQueue"))
        assert {"http", "client"} <= set(tokens("HTTPClient"))
        assert "the" not in tokens("the queue")

    def test_ranks_the_file_named_by_the_issue_first(self):
        files = {
            "src/upload/UploadQueue.java": "class UploadQueue { void drain() { items.clear(); } }",
            "src/settings/Settings.java": "class Settings { String theme; }",
            "src/map/MapView.java": "class MapView { void moveCamera() {} }",
        }
        ranked = Bm25(files).rank("Crash when the upload queue is empty")
        assert ranked[0] == "src/upload/UploadQueue.java"
        assert "src/settings/Settings.java" not in ranked  # no shared terms, no score


class TestMetrics:
    def test_hits_and_reciprocal_rank(self):
        ranked = ["a", "b", "c", "d"]
        assert not hit_at(ranked, ["c"], 2)
        assert hit_at(ranked, ["c"], 3)
        assert reciprocal_rank(ranked, ["x", "b"]) == 0.5
        assert reciprocal_rank(ranked, ["x"]) == 0.0

    def test_summary(self):
        result = summarise([(["a", "b"], ["a"]), (["b", "c"], ["c"])])
        assert result["recall@1"] == 0.5
        assert result["recall@3"] == 1.0
        assert result["mrr"] == 0.75


class TestSource:
    def test_safe_relative_strips_the_top_folder_and_rejects_escapes(self):
        assert safe_relative("acme-app-abc123/src/A.java") == "src/A.java"
        assert safe_relative("acme-app-abc123/../../etc/passwd") is None
        assert safe_relative("acme-app-abc123") is None

    def test_extract_keeps_only_safe_candidate_files(self, tmp_path):
        buffer = io.BytesIO()
        with tarfile.open(fileobj=buffer, mode="w:gz") as archive:

            def add(name: str, data: bytes = b"x", kind: bytes = tarfile.REGTYPE) -> None:
                info = tarfile.TarInfo(name)
                info.type = kind
                info.size = len(data) if kind == tarfile.REGTYPE else 0
                if kind == tarfile.SYMTYPE:
                    info.linkname = "/etc/passwd"
                archive.addfile(info, io.BytesIO(data) if kind == tarfile.REGTYPE else None)

            add("top/src/App.java", b"class App {}")
            add("top/src/AppTest.java")
            add("top/README.md")
            add("top/../evil.py")
            add("top/src/link.py", kind=tarfile.SYMTYPE)
        buffer.seek(0)
        chunks = iter([buffer.getvalue()[i : i + 7] for i in range(0, len(buffer.getvalue()), 7)])
        count = extract_sources(_Reader(chunks), tmp_path)
        written = sorted(
            p.relative_to(tmp_path).as_posix() for p in tmp_path.rglob("*") if p.is_file()
        )
        assert count == 1
        assert written == ["src/App.java"]
        assert not (tmp_path.parent / "evil.py").exists()
