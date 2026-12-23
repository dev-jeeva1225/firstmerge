"""The brief as the LLM must return it. Anything that does not parse is rejected (AI rule 5)."""

from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=400)]


class BriefFile(BaseModel):
    model_config = ConfigDict(extra="ignore")

    path: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]
    role: Literal["change", "read"]
    start_line: int = Field(ge=1)
    end_line: int = Field(ge=1)
    why: Text


class Brief(BaseModel):
    model_config = ConfigDict(extra="ignore")

    summary: Text
    files: list[BriefFile] = Field(min_length=1, max_length=4)
    flow: list[Text] = Field(min_length=1, max_length=6)
    steps: list[Text] = Field(min_length=1, max_length=7)
