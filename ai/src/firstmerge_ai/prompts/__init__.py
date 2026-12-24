"""Versioned prompts (root CLAUDE.md, AI rule 3).

A version covers the prompt text and the context settings that shape what the model sees.
A change means a new entry and a new PROMPT_VERSION (semver: patch for wording, minor for
retrieval or new optional fields, major for a schema change), then an eval run whose
results are committed. Old entries stay, so any brief can be traced and re-run exactly.
"""

from __future__ import annotations

from dataclasses import dataclass
from functools import cache
from pathlib import Path

_DIR = Path(__file__).parent


@dataclass(frozen=True)
class PromptSpec:
    file: str
    max_files: int  # BM25 candidates shown to the model
    outline_lines: int  # definitions shown per file
    match_lines: int  # lines that share words with the issue, per file


VERSIONS: dict[str, PromptSpec] = {
    "brief-v1": PromptSpec("brief_v1.md", max_files=10, outline_lines=20, match_lines=6),
    # More candidates with shorter outlines (gold coverage 71% -> 82% on dev at about the
    # same tokens), ranges must include a shown line, no empty or repeated file lists.
    "brief-1.1.0": PromptSpec("brief-1.1.0.md", max_files=20, outline_lines=12, match_lines=4),
}
PROMPT_VERSION = "brief-1.1.0"

# The review explainer's prompts (D24). Same rules: a change is a new file and a new version,
# then an eval run (`python -m firstmerge_ai.evals.reviews run`) with results committed.
REVIEW_VERSIONS: dict[str, str] = {
    "review-1.0.0": "review-1.0.0.md",
    # At most 5 actions (group the rest), and no comment numbers when there are no inline
    # comments: the two ways 1.0.0 replies were dropped on dev.
    "review-1.1.0": "review-1.1.0.md",
}
REVIEW_PROMPT_VERSION = "review-1.1.0"


def spec(version: str = PROMPT_VERSION) -> PromptSpec:
    return VERSIONS[version]


@cache
def load(version: str = PROMPT_VERSION) -> str:
    return (_DIR / VERSIONS[version].file).read_text()


@cache
def load_review(version: str = REVIEW_PROMPT_VERSION) -> str:
    return (_DIR / REVIEW_VERSIONS[version]).read_text()
