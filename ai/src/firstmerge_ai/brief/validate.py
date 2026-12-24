"""Checks every brief before anyone sees it (AI rules 1, 2 and 5).

- Citations: each file must be one the model was shown, and each line range must exist in
  that file at the brief's commit.
- No patch: no code blocks, no diffs, no lines that read like code to paste.
A brief that fails any check is dropped whole, never repaired or shown.
"""

from __future__ import annotations

import json
import re

from pydantic import ValidationError

from firstmerge_ai.brief.context import Context
from firstmerge_ai.brief.schema import Brief

MAX_RANGE = 200
# A +/- line that carries code characters. Plain "- Open the file" bullets stay allowed.
DIFF_LINE = re.compile(r"^\s*[+-]\s?\S[^\n]*[;{}=]", re.MULTILINE)
CODE_CHARS = re.compile(r"[;{}]|=>|:=|\)\s*\{")
INLINE = re.compile(r"`([^`\n]+)`")
# A name, a call or a path: `UploadQueue.next()`, `items.get(0)`, `src/app.ts`, `Foo#bar`.
NAME = re.compile(r"[\w.:/#$@<>\[\]-]+(\([\w., ]{0,40}\))?")
INLINE_NAME = re.compile(r"`[\w.:/#$@<>\[\]-]+(?:\([\w., ]{0,40}\))?`")
STATEMENT = re.compile(r"[;{}]|\breturn\b|\bif\s*\(|[^=!<>]=[^=]|=>")
FENCE = re.compile(r"```|~~~|^\s*@@ |diff --git", re.MULTILINE)


class InvalidBrief(Exception):
    """The reply cannot be shown. The message names the rule it broke."""


def parse(text: str) -> Brief:
    try:
        data = json.loads(_strip_wrapper(text))
    except ValueError:
        raise InvalidBrief("reply is not JSON") from None
    try:
        return Brief.model_validate(data)
    except ValidationError as error:
        raise InvalidBrief(f"schema: {error.error_count()} problem(s)") from None


def check_citations(brief: Brief, context: Context) -> None:
    for f in brief.files:
        view = context.views.get(f.path)
        if view is None:
            raise InvalidBrief(f"cites a file it was not shown: {f.path}")
        if f.start_line > f.end_line:
            raise InvalidBrief(f"line range runs backwards in {f.path}")
        if f.end_line > view.line_count:
            raise InvalidBrief(f"line {f.end_line} is past the end of {f.path}")
        if f.end_line - f.start_line > MAX_RANGE:
            raise InvalidBrief(f"line range too wide in {f.path}")
        if not any(f.start_line <= n <= f.end_line for n in view.shown):
            raise InvalidBrief(f"cites lines it was not shown in {f.path}")


def check_no_patch(brief: Brief) -> None:
    texts = [brief.summary, *brief.flow, *brief.steps, *(f.why for f in brief.files)]
    for text in texts:
        problem = patch_problem(text)
        if problem:
            raise InvalidBrief(problem)


def patch_problem(text: str) -> str | None:
    """Why this text reads like code to paste, or None when it is plain words.

    Shared by every AI output a newcomer sees (briefs, review explanations), so the
    no-patch rule is the same everywhere.
    """
    for span in INLINE.findall(text):
        if not NAME.fullmatch(span) and STATEMENT.search(span):
            return "contains code to paste inside backticks"
    plain = _without_inline_code(text)
    if FENCE.search(text) or DIFF_LINE.search(plain):
        return "contains a code block or a diff"
    if len(CODE_CHARS.findall(plain)) >= 3:
        return "contains code to paste"
    return None


def validate(text: str, context: Context) -> Brief:
    brief = parse(text)
    check_citations(brief, context)
    check_no_patch(brief)
    return brief


def _strip_wrapper(text: str) -> str:
    """Some models wrap JSON in a ```json fence despite response_format. Unwrap only that."""
    stripped = text.strip()
    match = re.fullmatch(r"```(?:json)?\s*(\{.*\})\s*```", stripped, re.DOTALL)
    return match.group(1) if match else stripped


def _without_inline_code(text: str) -> str:
    """Inline `names` are fine to mention; only names are removed before counting code."""
    return INLINE_NAME.sub("", text)
