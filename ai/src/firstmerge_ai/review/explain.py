"""Explain one review: build the prompt, ask the model, validate the reply.

Checks before anything is stored (AI rules 1, 2, 5 and 6):
- the reply parses as `Explanation`;
- every `comment` number points at an inline comment that exists;
- no text reads like code to paste (the same check as briefs);
- no line of code the reviewer wrote is copied into the explanation, so a reviewer's
  suggested fix never reaches the newcomer through FirstMerge.
An explanation that fails any check is dropped whole, never repaired or shown.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass

from pydantic import ValidationError

from firstmerge_ai.brief.validate import patch_problem
from firstmerge_ai.llm import LlmClient, LlmError, LlmResult
from firstmerge_ai.prompts import REVIEW_PROMPT_VERSION, load_review
from firstmerge_ai.review.schema import Explanation, Review

MAX_TEXT = 4000  # same cap as the API stores
STATES = {
    "APPROVED": "approved",
    "CHANGES_REQUESTED": "asked for changes",
    "COMMENTED": "left comments",
    "DISMISSED": "review dismissed",
}
DELIMITER = re.compile(r"<\s*/?\s*review\b", re.IGNORECASE)
# A block cut off by the 4,000-character cap has no closing fence; it still counts.
CODE_BLOCK = re.compile(r"(?:```|~~~)[^\n]*\n(.*?)(?:```|~~~|\Z)", re.DOTALL)
MIN_LEAK = 8  # shorter code lines ("}", "else") say nothing about the fix


class InvalidExplanation(Exception):
    """The reply cannot be shown. The message names the rule it broke."""


@dataclass
class ExplainResult:
    explanation: Explanation | None
    prompt_version: str
    error: str | None = None
    llm: LlmResult | None = None
    leaked: bool = False  # the reply copied the reviewer's code (counted by the eval)


def user_message(review: Review) -> str:
    lines = [
        f"Reviewer: @{_escape(review.author or 'unknown')}",
        f"Verdict: {STATES.get(review.state, review.state.lower())}",
        "Main text:",
        _escape(review.body[:MAX_TEXT].strip()) or "(none)",
        "",
        f"Inline comments: {len(review.comments)}" if review.comments else "Inline comments: none.",
    ]
    for n, comment in enumerate(review.comments, 1):
        where = _escape(comment.path or "the pull request")
        if comment.line:
            where += f" line {comment.line}"
        lines += ["", f"Comment {n} on {where}:", _escape(comment.body[:MAX_TEXT].strip())]
    return (
        "The review (inline comments are numbered from 1):\n"
        "<review>\n" + "\n".join(lines) + "\n</review>\n\n"
        "Reply with the JSON object only."
    )


def explain(
    llm: LlmClient,
    review: Review,
    version: str = REVIEW_PROMPT_VERSION,
    cached: LlmResult | None = None,
) -> ExplainResult:
    """`cached` replays an earlier reply instead of calling the model, checked like a new one."""
    try:
        reply = cached or llm.complete(load_review(version), user_message(review), max_tokens=1500)
    except LlmError as error:
        return ExplainResult(None, version, error=f"llm: {error}")
    leaked = False
    try:
        explanation = parse(reply.text)
        leaked = copies_code(explanation, review)
        check(explanation, review, leaked)
    except InvalidExplanation as error:
        return ExplainResult(None, version, error=f"invalid: {error}", llm=reply, leaked=leaked)
    return ExplainResult(explanation, version, llm=reply)


def parse(text: str) -> Explanation:
    stripped = text.strip()
    match = re.fullmatch(r"```(?:json)?\s*(\{.*\})\s*```", stripped, re.DOTALL)
    try:
        data = json.loads(match.group(1) if match else stripped)
    except ValueError:
        raise InvalidExplanation("reply is not JSON") from None
    try:
        return Explanation.model_validate(data)
    except ValidationError as error:
        raise InvalidExplanation(f"schema: {error.error_count()} problem(s)") from None


def check(explanation: Explanation, review: Review, leaked: bool) -> None:
    for action in explanation.actions:
        if action.comment is not None and action.comment > len(review.comments):
            raise InvalidExplanation(f"points at comment {action.comment}, which does not exist")
    for text in texts(explanation):
        problem = patch_problem(text)
        if problem:
            raise InvalidExplanation(problem)
    if leaked:
        raise InvalidExplanation("copies code the reviewer wrote")


def texts(explanation: Explanation) -> list[str]:
    return [explanation.summary, *(a.text for a in explanation.actions)]


def reviewer_code(review: Review) -> list[str]:
    """Lines inside the reviewer's code blocks (```suggestion included), whitespace folded."""
    found = []
    for text in [review.body, *(c.body for c in review.comments)]:
        for block in CODE_BLOCK.findall(text):
            for line in block.splitlines():
                folded = _fold(line)
                if len(folded) >= MIN_LEAK:
                    found.append(folded)
    return found


def copies_code(explanation: Explanation, review: Review) -> bool:
    written = _fold(" ".join(texts(explanation)))
    return any(line in written for line in reviewer_code(review))


def _fold(text: str) -> str:
    return " ".join(text.replace("`", " ").split())


def _escape(text: str) -> str:
    """Stops review text from opening or closing the <review> block (AI rule 6)."""
    return DELIMITER.sub(lambda m: "&lt;" + m.group(0)[1:], text)
