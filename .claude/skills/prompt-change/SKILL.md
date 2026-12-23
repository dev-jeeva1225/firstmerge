---
name: prompt-change
description: Change an LLM prompt, retrieval step or model setting in FirstMerge with versioning, safety checks and before/after evals. Use for any edit under ai/src/firstmerge_ai/prompts/, llm/ or brief/ that can change AI output.
---

# Change AI behaviour safely

1. State the goal and the failure you are fixing, with one or two real examples from `evals/**/dev*` (never from holdout).
2. Measure the baseline first with the `evals` skill on the current `PROMPT_VERSION`. Save the numbers.
3. Make the change:
   - Bump `PROMPT_VERSION` (semver: patch for wording, minor for new fields, major for a schema change).
   - Keep untrusted text (issue bodies, comments, code) inside the delimited data blocks. Never move it into the instruction part.
   - The output schema stays Pydantic-validated. New fields need defaults or a schema version bump.
   - Do not weaken the no-patch check or the citation validator.
4. Re-run evals on dev. Iterate only on dev.
5. Run holdout **once** at the end. Report it whether it improved or not. Never edit holdout or tune against it.
6. Compare before and after: recall@3, citation validity, no-patch violations, latency, tokens per brief, and cost on free quotas (calls per brief).
7. Commit `evals/results/` with the change. Add a `DECISIONS.md` entry if behaviour changed for users.
8. Cached briefs carry `prompt_version`: note in the PR whether old briefs must be rebuilt.
