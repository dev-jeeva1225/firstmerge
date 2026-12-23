"""Which files count as source code, tests, docs or vendored output.

The eval's ground truth is the set of non-test source files a merged fix changed, and the
retrievers rank the same kind of file. Both sides share these rules so neither is favoured.
"""

from __future__ import annotations

import re
from pathlib import PurePosixPath

CODE_EXTENSIONS = frozenset(
    {
        ".java", ".kt", ".kts", ".scala", ".groovy",
        ".py",
        ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".vue", ".svelte",
        ".go", ".rs", ".rb", ".php", ".cs", ".swift", ".dart",
        ".c", ".h", ".cc", ".cpp", ".hpp",
    }
)  # fmt: skip

TEST_PATH = re.compile(
    r"(^|/)(tests?|__tests__|__mocks__|specs?|testing|androidTest|testFixtures|e2e)(/|$)"
    r"|(^|/)test_[^/]*\.py$|(^|/)conftest\.py$"
    r"|_tests?\.(py|go|rs|rb|dart|c|cc|cpp|php)$|_spec\.rb$"
    r"|\.(test|spec)\.[cm]?[jt]sx?$"
    # Case-sensitive, so FooTest.java is a test and Latest.java is not.
    r"|(?-i:Tests?|Spec|(?<=[a-z])IT)\.(java|kt|scala|cs|groovy|php|swift)$",
    re.IGNORECASE,
)

SKIP_PATH = re.compile(
    r"(^|/)(node_modules|vendor|third[_-]?party|dist|build|out|target|\.git|\.github"
    r"|__snapshots__|generated|gen|site-packages|\.venv|venv|bower_components)(/|$)"
    r"|\.min\.[cm]?js$|\.bundle\.js$|\.d\.ts$|_pb2(_grpc)?\.py$",
    re.IGNORECASE,
)

MAX_SOURCE_BYTES = 200_000


def is_code(path: str) -> bool:
    return PurePosixPath(path).suffix.lower() in CODE_EXTENSIONS


def is_test(path: str) -> bool:
    return bool(TEST_PATH.search(path))


def is_skipped(path: str) -> bool:
    return bool(SKIP_PATH.search(path))


def is_candidate(path: str) -> bool:
    """A file a brief could send a newcomer to change: source code, not tests or vendored."""
    return is_code(path) and not is_test(path) and not is_skipped(path)
