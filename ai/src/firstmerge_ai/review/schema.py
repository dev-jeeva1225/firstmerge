"""Review explainer input and output. Anything that does not parse is rejected (AI rule 5)."""

from __future__ import annotations

import hashlib
import json
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=400)]


class Comment(BaseModel):
    """One inline comment, as the API stores it in `tracked_pr.reviews`."""

    model_config = ConfigDict(extra="ignore")

    path: str | None = None
    line: int | None = None
    body: str = ""
    url: str | None = None


class Review(BaseModel):
    """One review by someone other than the PR's author (`TrackedPr.Review` in the API)."""

    model_config = ConfigDict(extra="ignore")

    author: str | None = None
    state: str
    at: str | None = None
    body: str = ""
    url: str
    comments: list[Comment] = Field(default_factory=list)

    def has_text(self) -> bool:
        return bool(self.body.strip()) or any(c.body.strip() for c in self.comments)

    def content_hash(self) -> str:
        """Changes when the reviewer edits the text, so an edited review is explained again."""
        content = {"body": self.body, "comments": [[c.path, c.line, c.body] for c in self.comments]}
        raw = json.dumps(content, sort_keys=True, ensure_ascii=False)
        return hashlib.sha256(raw.encode()).hexdigest()[:32]


class Action(BaseModel):
    model_config = ConfigDict(extra="ignore")

    text: Text
    comment: int | None = Field(default=None, ge=1)  # 1-based number of an inline comment


class Explanation(BaseModel):
    model_config = ConfigDict(extra="ignore")

    summary: Text
    actions: list[Action] = Field(default_factory=list, max_length=5)
