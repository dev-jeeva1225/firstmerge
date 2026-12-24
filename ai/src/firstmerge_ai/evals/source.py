"""Fetches a repository's source code at one commit, as data only.

Uses GitHub's tarball endpoint instead of `git clone`: nothing from the repository is ever
run (no hooks, no submodules, no LFS filters), and the stream is read member by member so
only candidate source files are kept. Files are cached on disk by repo and commit.

A snapshot is extracted into a private temp folder and renamed into place only after the
gzip stream ended properly, so a cut-off download or a parallel worker can never leave a
partial snapshot in the cache.
"""

from __future__ import annotations

import os
import shutil
import tarfile
import tempfile
import time
import zlib
from collections.abc import Iterator
from pathlib import Path, PurePosixPath

import httpx

from firstmerge_ai.evals.files import MAX_SOURCE_BYTES, is_candidate

ATTEMPTS = 3
CACHE = Path(os.environ.get("FIRSTMERGE_CACHE", Path.home() / ".cache" / "firstmerge")) / "src"


class DownloadTooSlow(Exception):
    """A download passed its time limit. Not retried: a huge archive would only fail again."""


def _deadline(chunks: Iterator[bytes], max_seconds: float | None) -> Iterator[bytes]:
    if max_seconds is None:
        yield from chunks
        return
    end = time.monotonic() + max_seconds
    for chunk in chunks:
        if time.monotonic() > end:
            raise DownloadTooSlow(f"took longer than {max_seconds:.0f} s")
        yield chunk


class TruncatedArchive(Exception):
    """The download ended before the end of the gzip stream."""


def safe_relative(member_name: str) -> str | None:
    """Strips the tarball's top folder; rejects absolute paths and `..` escapes."""
    parts = PurePosixPath(member_name).parts[1:]
    if not parts or any(p in ("..", "") for p in parts) or member_name.startswith("/"):
        return None
    return "/".join(parts)


def extract_sources(stream, dest: Path) -> int:
    """Writes candidate source files from an uncompressed tar stream into dest.

    Paths that differ only in letter case are kept once (the first wins), so extraction
    behaves the same on case-insensitive filesystems such as macOS's default.
    """
    count = 0
    seen: set[str] = set()
    with tarfile.open(fileobj=stream, mode="r|") as archive:
        for member in archive:
            if not member.isfile() or member.size > MAX_SOURCE_BYTES:
                continue  # skips symlinks, devices and big generated files
            rel = safe_relative(member.name)
            if rel is None or not is_candidate(rel) or rel.casefold() in seen:
                continue
            handle = archive.extractfile(member)
            if handle is None:
                continue
            target = dest / rel
            try:
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(handle.read())
            except OSError:  # a file and a folder with clashing names: skip the file
                continue
            seen.add(rel.casefold())
            count += 1
    return count


def checkout(http: httpx.Client, repo: str, sha: str, max_seconds: float | None = None) -> Path:
    """Returns a folder with the repo's candidate source files at `sha`, downloading once.

    `max_seconds` caps one download, so a single huge repo cannot use up a batch run.
    """
    dest = CACHE / repo.replace("/", "__") / sha
    if (dest / ".complete").exists():
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    url = f"https://api.github.com/repos/{repo}/tarball/{sha}"
    for attempt in range(ATTEMPTS):
        work = Path(tempfile.mkdtemp(prefix=f".{sha[:12]}-", dir=dest.parent))
        try:
            with http.stream("GET", url, timeout=300) as response:
                response.raise_for_status()
                reader = Gunzip(_deadline(response.iter_bytes(), max_seconds))
                extract_sources(reader, work)
                reader.finish()
            (work / ".complete").touch()
            _publish(work, dest)
            return dest
        except (httpx.TransportError, TruncatedArchive):  # dropped or cut-off downloads
            shutil.rmtree(work, ignore_errors=True)
            if attempt == ATTEMPTS - 1:
                raise
            time.sleep(5 * (attempt + 1))
        except BaseException:
            shutil.rmtree(work, ignore_errors=True)
            raise
    return dest  # not reached


def _publish(work: Path, dest: Path) -> None:
    """Moves a finished snapshot into place. If another worker won the race, keeps theirs."""
    if (dest / ".complete").exists():
        shutil.rmtree(work, ignore_errors=True)
        return
    shutil.rmtree(dest, ignore_errors=True)  # a leftover from an older, interrupted layout
    try:
        work.rename(dest)
    except OSError:
        shutil.rmtree(work, ignore_errors=True)
        if not (dest / ".complete").exists():
            raise


def read_sources(root: Path) -> dict[str, str]:
    files: dict[str, str] = {}
    for path in root.rglob("*"):
        rel = path.relative_to(root).as_posix()
        # Filtering again here means a rule change also applies to snapshots cached earlier.
        if path.is_file() and is_candidate(rel):
            files[rel] = path.read_text(errors="replace")
    return files


class Gunzip:
    """A read-only file object that gunzips an iterator of byte chunks.

    tarfile's own stream mode stops at the first empty tar block and never checks the gzip
    trailer, so a download cut at a block boundary would look complete. `finish()` drains
    the rest of the stream and raises TruncatedArchive unless the gzip stream really ended.
    """

    def __init__(self, chunks: Iterator[bytes]):
        self._chunks = chunks
        self._inflate = zlib.decompressobj(wbits=16 + zlib.MAX_WBITS)
        self._buffer = bytearray()

    def _pump(self) -> bool:
        if self._inflate.eof:
            return False
        chunk = next(self._chunks, None)
        if chunk is None:
            return False
        self._buffer += self._inflate.decompress(chunk)
        return True

    def read(self, size: int = -1) -> bytes:
        while (size < 0 or len(self._buffer) < size) and self._pump():
            pass
        if size < 0 or size >= len(self._buffer):
            data, self._buffer = bytes(self._buffer), bytearray()
        else:
            data = bytes(self._buffer[:size])
            del self._buffer[:size]
        return data

    def finish(self) -> None:
        while self._pump():
            self._buffer.clear()
        if not self._inflate.eof:
            raise TruncatedArchive("the archive ended before its gzip trailer")
