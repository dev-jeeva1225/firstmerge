import io
import tarfile
from datetime import UTC, datetime

import pytest

from firstmerge_ai.evals.bm25 import Bm25, tokens
from firstmerge_ai.evals.dataset import EvalCase, case_from_issue, names_a_gold_file, split_of
from firstmerge_ai.evals.files import is_candidate, is_test
from firstmerge_ai.evals.metrics import hit_at, reciprocal_rank, summarise
from firstmerge_ai.evals.source import (
    Gunzip,
    TruncatedArchive,
    _publish,
    extract_sources,
    safe_relative,
)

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
            "src/FooTest.php",
            "lib/foo_test.rb",
            "absl/strings/str_cat_test.cc",
            "lib/foo_test.dart",
            "Sources/App/FooTests.swift",
            "src/FooSpec.kt",
            "src/main/java/a/RegistryIT.java",
        ]:
            assert is_test(path), path
            assert not is_candidate(path), path

    def test_source_files_are_candidates(self):
        assert is_candidate("src/main/java/a/Latest.java")  # "test" inside a word is fine
        assert is_candidate("pkg/contest.py")
        assert is_candidate("src/main/java/a/GIT.java")  # "IT" only counts after a lowercase letter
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

    def test_renamed_files_are_not_gold(self):
        pr = issue()["closedByPullRequestsReferences"]["nodes"][0]
        renamed = {
            **pr,
            "changedFiles": 2,
            "files": {
                "nodes": [
                    {"path": "src/New.java", "changeType": "RENAMED"},
                    {"path": "src/Kept.java", "changeType": "MODIFIED"},
                ]
            },
        }
        refs = {"nodes": [renamed]}
        case = case_from_issue("a/b", [], issue(closedByPullRequestsReferences=refs), SINCE)
        assert case is not None and case.gold_files == ["src/Kept.java"]

    def test_rejects_issues_with_more_linked_prs_than_returned(self):
        refs = {**issue()["closedByPullRequestsReferences"], "totalCount": 6}
        assert case_from_issue("a/b", [], issue(closedByPullRequestsReferences=refs), SINCE) is None

    def test_until_leaves_out_newer_issues(self):
        until = datetime(2026, 2, 1, tzinfo=UTC)
        assert case_from_issue("a/b", [], issue(), SINCE, until) is None

    def test_rejects_a_truncated_file_list(self):
        pr = issue()["closedByPullRequestsReferences"]["nodes"][0]
        refs = {"nodes": [{**pr, "changedFiles": 5}]}  # GitHub returned fewer files than changed
        assert case_from_issue("a/b", [], issue(closedByPullRequestsReferences=refs), SINCE) is None

    def test_split_is_stable_and_by_repo(self):
        assert split_of("acme/app") == split_of("ACME/app")
        names = [f"org/repo{i}" for i in range(400)]
        share = sum(split_of(n) == "holdout" for n in names) / len(names)
        assert 0.25 < share < 0.45


class TestNamesAGoldFile:
    def case(self, text: str, gold: list[str]) -> EvalCase:
        made = case_from_issue("a/b", [], issue(body=text + " " + "x" * 40), SINCE)
        assert made is not None
        return made.model_copy(update={"gold_files": gold})

    def test_specific_names_count_as_whole_identifiers(self):
        assert names_a_gold_file(self.case("UploadQueue drops items", ["src/UploadQueue.java"]))
        assert not names_a_gold_file(
            self.case("MyUploadQueueX drops items", ["src/UploadQueue.java"])
        )

    def test_generic_names_need_the_extension(self):
        assert not names_a_gold_file(self.case("the application crashes", ["src/app.ts"]))
        assert not names_a_gold_file(self.case("the index page is blank", ["web/index.tsx"]))
        assert names_a_gold_file(self.case("see index.tsx line 4", ["web/index.tsx"]))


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

    @staticmethod
    def tarball(members: list[tuple[str, bytes, bytes]]) -> bytes:
        buffer = io.BytesIO()
        with tarfile.open(fileobj=buffer, mode="w:gz") as archive:
            for name, data, kind in members:
                info = tarfile.TarInfo(name)
                info.type = kind
                info.size = len(data) if kind == tarfile.REGTYPE else 0
                if kind == tarfile.SYMTYPE:
                    info.linkname = "/etc/passwd"
                archive.addfile(info, io.BytesIO(data) if kind == tarfile.REGTYPE else None)
        return buffer.getvalue()

    @staticmethod
    def chunks(data: bytes, size: int = 7):
        return iter([data[i : i + size] for i in range(0, len(data), size)])

    def test_extract_keeps_only_safe_candidate_files(self, tmp_path):
        reg, sym = tarfile.REGTYPE, tarfile.SYMTYPE
        data = self.tarball(
            [
                ("top/src/App.java", b"class App {}", reg),
                ("top/src/AppTest.java", b"x", reg),
                ("top/README.md", b"x", reg),
                ("top/../evil.py", b"x", reg),
                ("top/src/link.py", b"", sym),
                ("top/src/app.java", b"class app {}", reg),  # differs only in case: first one wins
            ]
        )
        reader = Gunzip(self.chunks(data))
        count = extract_sources(reader, tmp_path)
        reader.finish()
        written = sorted(
            p.relative_to(tmp_path).as_posix() for p in tmp_path.rglob("*") if p.is_file()
        )
        assert count == 1
        assert written == ["src/App.java"]
        assert (tmp_path / "src/App.java").read_bytes() == b"class App {}"
        assert not (tmp_path.parent / "evil.py").exists()

    def test_a_cut_off_download_is_detected(self, tmp_path):
        data = self.tarball([("top/src/App.java", b"class App {}" * 50, tarfile.REGTYPE)])
        reader = Gunzip(self.chunks(data[:-8]))  # drop the gzip trailer
        with pytest.raises((TruncatedArchive, tarfile.TarError, EOFError)):
            extract_sources(reader, tmp_path)
            reader.finish()

    def test_a_download_past_its_time_limit_stops(self):
        from firstmerge_ai.evals.source import DownloadTooSlow, _deadline

        with pytest.raises(DownloadTooSlow):
            list(_deadline(iter([b"a", b"b"]), max_seconds=-1))
        assert list(_deadline(iter([b"a", b"b"]), max_seconds=None)) == [b"a", b"b"]

    def test_publish_keeps_a_snapshot_another_worker_finished(self, tmp_path):
        dest = tmp_path / "dest"
        dest.mkdir()
        (dest / ".complete").touch()
        (dest / "A.java").write_text("theirs")
        work = tmp_path / "work"
        work.mkdir()
        (work / "A.java").write_text("mine")
        _publish(work, dest)
        assert (dest / "A.java").read_text() == "theirs"
        assert not work.exists()

    def test_publish_moves_a_finished_snapshot_into_place(self, tmp_path):
        work = tmp_path / "work"
        work.mkdir()
        (work / ".complete").touch()
        dest = tmp_path / "dest"
        _publish(work, dest)
        assert (dest / ".complete").exists()
