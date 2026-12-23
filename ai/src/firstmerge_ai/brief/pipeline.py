"""One brief: retrieve candidates, ask the model, validate, rank.

The ranking used by the eval is the brief's files in its order, then the remaining BM25
candidates. When the brief is dropped, the ranking is empty for the brief itself (a dropped
brief shows nothing to a newcomer) and the eval counts it as a miss.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from firstmerge_ai.brief.context import Context, build_context, issue_block
from firstmerge_ai.brief.schema import Brief
from firstmerge_ai.brief.validate import InvalidBrief, validate
from firstmerge_ai.llm import LlmClient, LlmError, LlmResult
from firstmerge_ai.prompts import PROMPT_VERSION, load


@dataclass
class BriefResult:
    brief: Brief | None
    context: Context
    prompt_version: str = PROMPT_VERSION
    error: str | None = None
    llm: LlmResult | None = None
    ranked: list[str] = field(default_factory=list)


def user_message(title: str, body: str, context: Context) -> str:
    return (
        "CANDIDATE FILES (outline lines as `number: text`; cite only these paths and lines):\n"
        f"{context.render()}\n\n"
        "The newcomer's issue:\n"
        f"{issue_block(title, body)}\n\n"
        "Reply with the JSON object only."
    )


def make_brief(llm: LlmClient, title: str, body: str, files: dict[str, str]) -> BriefResult:
    context = build_context(files, f"{title}\n{body}")
    if not context.candidates:
        return BriefResult(None, context, error="no candidate files")
    try:
        reply = llm.complete(load(), user_message(title, body, context))
    except LlmError as error:
        return BriefResult(None, context, error=f"llm: {error}")
    try:
        brief = validate(reply.text, context)
    except InvalidBrief as error:
        return BriefResult(None, context, error=f"invalid: {error}", llm=reply)
    picked = [f.path for f in brief.files]
    ranked = list(dict.fromkeys(picked + context.candidates))
    return BriefResult(brief, context, llm=reply, ranked=ranked)
