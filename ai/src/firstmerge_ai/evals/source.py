"""Fetches a repository's source code at one commit, as data only.

Uses GitHub's tarball endpoint instead of `git clone`: nothing from the repository is ever
run (no hooks, no submodules, no LFS filters), and the stream is read member by member so
only candidate source files are kept. Files are cached on disk by repo and commit.
"""

from __future__ import annotations

import os
import shutil
import tarfile
import time
from pathlib import Path, PurePosixPath

import httpx

from firstmerge_ai.evals.files import MAX_SOURCE_BYTES, is_candidate

ATTEMPTS = 3
CACHE = Path(os.environ.get("FIRSTMERGE_CACHE", Path.home() / ".cache" / "firstmerge")) / "src"


def safe_relative(member_name: str) -> str | None:
    """Strips the tarball's top folder; rejects absolute paths and `..` escapes."""
    parts = PurePosixPath(member_name).parts[1:]
    if not parts or any(p in ("..", "") for p in parts) or member_name.startswith("/"):
        return None
    return "/".join(parts)


def extract_sources(stream, dest: Path) -> int:
    """Writes candidate source files from a .tar.gz stream into dest. Returns the count."""
    count = 0
    with tarfile.open(fileobj=stream, mode="r|gz") as archive:
        for member in archive:
            if not member.isfile() or member.size > MAX_SOURCE_BYTES:
                continue  # skips symlinks, devices and big generated files
            rel = safe_relative(member.name)
            if rel is None or not is_candidate(rel):
                continue
            handle = archive.extractfile(member)
            if handle is None:
                continue
            target = dest / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(handle.read())
            count += 1
    return count


def checkout(http: httpx.Client, repo: str, sha: str) -> Path:
    """Returns a folder with the repo's candidate source files at `sha`, downloading once."""
    dest = CACHE / repo.replace("/", "__") / sha
    done = dest / ".complete"
    if done.exists():
        return dest
    url = f"https://api.github.com/repos/{repo}/tarball/{sha}"
    for attempt in range(ATTEMPTS):
        shutil.rmtree(dest, ignore_errors=True)
        dest.mkdir(parents=True)
        try:
            with http.stream("GET", url, timeout=300) as response:
                response.raise_for_status()
                extract_sources(_Reader(response.iter_bytes()), dest)
            break
        except httpx.TransportError:  # dropped connections and timeouts on big archives
            if attempt == ATTEMPTS - 1:
                raise
            time.sleep(5 * (attempt + 1))
    done.touch()
    return dest


def read_sources(root: Path) -> dict[str, str]:
    files: dict[str, str] = {}
    for path in root.rglob("*"):
        rel = path.relative_to(root).as_posix()
        # Filtering again here means a rule change also applies to snapshots cached earlier.
        if path.is_file() and is_candidate(rel):
            files[rel] = path.read_text(errors="replace")
    return files


class _Reader:
    """A minimal file object over an iterator of byte chunks, for tarfile's stream mode."""

    def __init__(self, chunks):
        self._chunks = chunks
        self._buffer = b""

    def read(self, size: int = -1) -> bytes:
        while size < 0 or len(self._buffer) < size:
            chunk = next(self._chunks, None)
            if chunk is None:
                break
            self._buffer += chunk
        if size < 0:
            data, self._buffer = self._buffer, b""
        else:
            data, self._buffer = self._buffer[:size], self._buffer[size:]
        return data
