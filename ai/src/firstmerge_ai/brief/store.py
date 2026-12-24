"""The brief store: static JSON files the web app reads, kept on the `data` branch.

Layout under the store folder:
    index.json                   one entry per issue (built, or failed with a reason)
    ready.json                   which issues have a full tour or a keyword page, for the web app
    <owner>__<repo>/<number>.json  one built brief (a full AI tour)
    keyword/<owner>__<repo>/<number>.json  one keyword page, for issues with no tour yet (D21)

Everything in here came from strangers' repos and an LLM. It is validated before it is
written, and the web app escapes it again before rendering (AI rule 5).
"""

from __future__ import annotations

import hashlib
import json
import os
import tempfile
from datetime import datetime
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

SCHEMA_VERSION = 1
MAX_SNIPPET_LINES = 80
MAX_LINE_CHARS = 300


class _Model(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="ignore")


class StoredFile(_Model):
    path: str
    role: Literal["change", "read"]
    start_line: int
    end_line: int
    why: str
    blob_oid: str  # git blob id of the file at commit_sha; a new id means the code changed
    snippet: list[str]  # the cited lines, from start_line, at most MAX_SNIPPET_LINES


class StoredBrief(_Model):
    schema_version: int = SCHEMA_VERSION
    kind: Literal["full"] = "full"
    repo: str
    issue: int
    title: str
    commit_sha: str
    prompt_version: str
    provider: str
    model: str
    created_at: datetime
    issue_updated_at: datetime
    summary: str
    files: list[StoredFile]
    flow: list[str]
    steps: list[str]


class Entry(_Model):
    status: Literal["ok", "failed"]
    prompt_version: str
    commit_sha: str
    issue_updated_at: datetime
    created_at: datetime
    path: str | None = None  # the brief file, relative to the store, when status is ok
    reason: str | None = None  # why the last attempt failed
    attempts: int = 0  # failed attempts with this prompt version and issue text
    blobs: dict[str, str] = Field(default_factory=dict)  # cited path -> blob id, ok only


class KeywordFile(_Model):
    path: str
    start_line: int
    end_line: int
    terms: list[str]  # words from the issue that this file contains, rarest first
    blob_oid: str
    snippet: list[str]


class StoredKeyword(_Model):
    """Likely files from BM25, no LLM. Shown only while an issue has no full tour."""

    schema_version: int = SCHEMA_VERSION
    kind: Literal["keyword"] = "keyword"
    repo: str
    issue: int
    title: str
    commit_sha: str
    created_at: datetime
    files: list[KeywordFile]


class KeywordEntry(_Model):
    path: str
    commit_sha: str
    created_at: datetime
    blobs: dict[str, str] = Field(default_factory=dict)


class Index(_Model):
    schema_version: int = SCHEMA_VERSION
    generated_at: datetime | None = None
    briefs: dict[str, Entry] = Field(default_factory=dict)
    keyword: dict[str, KeywordEntry] = Field(default_factory=dict)
    # Repos (download failed) and issues (no file matched) to leave alone for a while, so
    # they do not take the first keyword slots, and minutes, of every run.
    keyword_misses: dict[str, datetime] = Field(default_factory=dict)


def key(repo: str, number: int) -> str:
    return f"{repo}#{number}"


def brief_path(repo: str, number: int) -> str:
    return f"{repo.replace('/', '__')}/{number}.json"


def keyword_path(repo: str, number: int) -> str:
    return f"keyword/{brief_path(repo, number)}"


def blob_oid(data: bytes) -> str:
    """The id git gives a file's content, so it can be compared with GitHub's without a clone."""
    return hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest()


def snippet(text: str, start: int, end: int) -> list[str]:
    lines = text.splitlines()[start - 1 : min(end, start - 1 + MAX_SNIPPET_LINES)]
    return [line[:MAX_LINE_CHARS] for line in lines]


class Store:
    def __init__(self, root: Path):
        self.root = root

    def load_index(self) -> Index:
        path = self.root / "index.json"
        if not path.exists():
            return Index()
        return Index.model_validate_json(path.read_text())

    def save_index(self, index: Index) -> None:
        self._write("index.json", index.model_dump(mode="json", by_alias=True))
        # The Pick screen only needs to know which issues have a tour. The full index (blob
        # ids, failures) is for the batch job and would cost every visitor ~10x the bytes.
        ready = sorted(k for k, e in index.briefs.items() if e.path)
        shown = set(ready)
        self._write(
            "ready.json",
            {
                "schemaVersion": SCHEMA_VERSION,
                "generatedAt": index.generated_at.isoformat() if index.generated_at else None,
                "briefs": ready,
                "keyword": sorted(k for k in index.keyword if k not in shown),
            },
        )

    def save_keyword(self, page: StoredKeyword) -> str:
        relative = keyword_path(page.repo, page.issue)
        self._write(relative, page.model_dump(mode="json", by_alias=True))
        return relative

    def save_brief(self, brief: StoredBrief) -> str:
        relative = brief_path(brief.repo, brief.issue)
        self._write(relative, brief.model_dump(mode="json", by_alias=True))
        return relative

    def delete(self, relative: str) -> None:
        (self.root / relative).unlink(missing_ok=True)

    def _write(self, relative: str, data: dict) -> None:
        """Writes through a temp file and a rename, so a killed job never leaves half a file."""
        path = self.root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".tmp-", suffix=".json")
        with os.fdopen(fd, "w") as handle:
            json.dump(data, handle, indent=1, ensure_ascii=False)
            handle.write("\n")
        os.chmod(tmp, 0o644)
        os.replace(tmp, path)
