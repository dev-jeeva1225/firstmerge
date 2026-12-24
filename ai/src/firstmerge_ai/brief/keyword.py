"""Keyword pages: the files most likely involved in an issue, with no LLM (DECISIONS D21).

Every free issue gets one, so the Understand step always leads somewhere, even when the
free LLM quotas are used up or gone. It is BM25 over the repo at the default branch head:
on the holdout set the top 3 files include a changed file 60% of the time (D18), and the
page says so. A full AI tour replaces it once one is built.
"""

from __future__ import annotations

from dataclasses import dataclass

from firstmerge_ai.brief.context import matching_lines, outline
from firstmerge_ai.evals.bm25 import MAX_CONTENT_CHARS, Bm25, tokens

TOP_FILES = 3
WINDOW = 24  # lines shown per file
LEAD = 4  # lines shown above the best matching line
MAX_TERMS = 6


@dataclass(frozen=True)
class KeywordPick:
    path: str
    start_line: int
    end_line: int
    terms: list[str]  # the issue's words this file contains, rarest first


def keyword_picks(files: dict[str, str], query: str, k: int = TOP_FILES) -> list[KeywordPick]:
    bm25 = Bm25(files)
    terms = set(tokens(query))
    picks = []
    for path in bm25.rank(query, k=k):
        content = files[path]
        lines = content.splitlines()
        if not lines:
            continue
        words = set(tokens(path.replace("/", " ").replace(".", " ")))
        words |= set(tokens(content[:MAX_CONTENT_CHARS]))
        found = sorted(terms & words, key=lambda t: (-bm25.idf.get(t, 0.0), t))[:MAX_TERMS]
        centre = _best_line(content, lines, terms, set(found))
        start = max(1, centre - LEAD)
        end = min(len(lines), start + WINDOW - 1)
        picks.append(KeywordPick(path, start, end, found))
    return picks


def _best_line(content: str, lines: list[str], terms: set[str], found: set[str]) -> int:
    """The line that shares the most words with the issue, else one with any, else the
    first definition, else the top of the file."""
    best = matching_lines(content, terms, 1)
    if best:
        return next(iter(best))
    for n, line in enumerate(lines, 1):
        if found & set(tokens(line)):
            return n
    first = outline(content, 1)
    return next(iter(first)) if first else 1
