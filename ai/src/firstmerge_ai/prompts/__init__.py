"""Versioned prompts (root CLAUDE.md, AI rule 3).

A prompt change means a new file and a new PROMPT_VERSION, then an eval run whose results
are committed. Old files stay, so any brief can be traced to the exact text that made it.
"""

from __future__ import annotations

from functools import cache
from pathlib import Path

PROMPT_VERSION = "brief-v1"
_DIR = Path(__file__).parent


@cache
def load(version: str = PROMPT_VERSION) -> str:
    return (_DIR / f"{version.replace('-', '_')}.md").read_text()
