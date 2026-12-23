"""Builds the model's view of the repo: a few candidate files, each as an outline.

The model never sees whole files. For each BM25 candidate it gets the definitions (classes,
functions, methods) with line numbers, plus the lines that share the most words with the
issue. The defaults keep one request near 5k tokens, inside Groq's free per-minute limit, and every
line number the model can cite is one it was shown.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from firstmerge_ai.evals.bm25 import Bm25, tokens

DEFINITION = re.compile(
    r"^\s*(?:@\w+\s+)*"
    r"(?:(?:public|private|protected|internal|static|final|abstract|open|override|async|export|"
    r"default|data|sealed|suspend|inline|pub(?:\(crate\))?)\s+)*"
    r"(?:class|interface|enum|record|object|trait|struct|impl|fn|fun|def|function|func|module|"
    r"type|const\s+\w+\s*=\s*(?:\(|async)|[\w<>\[\],.? ]+\s+\w+\s*\()"
)
MAX_LINE_CHARS = 140


@dataclass
class FileView:
    path: str
    line_count: int
    shown: dict[int, str] = field(default_factory=dict)  # line number -> text shown to the model


@dataclass
class Context:
    candidates: list[str]  # BM25 order
    views: dict[str, FileView]

    def render(self) -> str:
        parts = []
        for path in self.candidates:
            view = self.views[path]
            lines = "\n".join(f"{n}: {text}" for n, text in sorted(view.shown.items()))
            parts.append(
                f'<file path="{_attr(path)}" lines="{view.line_count}">\n{_escape(lines)}\n</file>'
            )
        return "\n".join(parts)


def outline(content: str, max_lines: int) -> dict[int, str]:
    shown: dict[int, str] = {}
    for n, line in enumerate(content.splitlines(), 1):
        if DEFINITION.match(line) and not line.strip().startswith(("return", "if", "for", "while")):
            shown[n] = line.strip()[:MAX_LINE_CHARS]
            if len(shown) >= max_lines:
                break
    return shown


def matching_lines(content: str, query_terms: set[str], max_lines: int) -> dict[int, str]:
    scored: list[tuple[int, int, str]] = []
    for n, line in enumerate(content.splitlines(), 1):
        hits = len(query_terms & set(tokens(line)))
        if hits >= 2 or (hits == 1 and len(query_terms) <= 3):
            scored.append((hits, n, line.strip()[:MAX_LINE_CHARS]))
    scored.sort(key=lambda s: (-s[0], s[1]))
    return {n: text for _, n, text in scored[:max_lines]}


def build_context(
    files: dict[str, str],
    query: str,
    max_files: int = 10,
    outline_lines: int = 20,
    match_lines: int = 6,
) -> Context:
    candidates = Bm25(files).rank(query, k=max_files)
    terms = set(tokens(query))
    views: dict[str, FileView] = {}
    for path in candidates:
        content = files[path]
        shown = outline(content, outline_lines)
        shown.update(matching_lines(content, terms, match_lines))
        views[path] = FileView(path, len(content.splitlines()), shown)
    return Context(candidates, views)


def issue_block(title: str, body: str) -> str:
    return f"<issue>\nTitle: {_escape(title)}\n\n{_escape(body)}\n</issue>"


DELIMITER = re.compile(r"<\s*/?\s*(?:issue|file)\b", re.IGNORECASE)


def _escape(text: str) -> str:
    """Stops untrusted text from opening or closing our delimiters (AI rule 6).

    Any `<issue`, `</ISSUE`, `< / file` and so on, in any letter case, loses its `<`.
    """
    return DELIMITER.sub(lambda m: "&lt;" + m.group(0)[1:], text)


def _attr(text: str) -> str:
    return text.replace('"', "&quot;").replace("<", "&lt;")
