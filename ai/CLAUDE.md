# ai/ (Python AI service and pipelines)

Owns everything that reads code or calls an LLM: repo curation, the brief pipeline (clone at a pinned commit, index, retrieve, generate, validate), the review explainer, and evals.

## Stack

Python 3.12, uv, FastAPI, Pydantic v2, httpx, pytest, ruff. Later: tree-sitter, sentence-transformers (`all-MiniLM-L6-v2`, run locally), rank-bm25.

## Planned layout

```
src/firstmerge_ai/
  main.py            FastAPI app (review explainer, rate-limited brief fallback)
  curation.py        repo scoring and gates
  llm/               the only LLM client: provider chain, budget, retries, local fallback
  prompts/           versioned prompt files + PROMPT_VERSION
  brief/             clone, index, retrieve, generate, validate (citations, no-patch check)
  evals/             dataset builders and scorers
```

## Rules

- Follow the AI product rules in the root `CLAUDE.md`. In short: no patches, verified citations, prompts versioned, schema-validated output, untrusted text delimited.
- Type hints everywhere; Pydantic models for every LLM input and output.
- Network calls: explicit timeouts, retries with backoff, and no secrets in logs or exceptions.
- Run untrusted repos as data only: never run their build, scripts or hooks. Clone with `--depth 1 --filter=blob:none` and disable git hooks.
- Tests never call real LLMs or GitHub. Use recorded fixtures; live checks go behind an env flag.
- Prompt or retrieval changes: use the `prompt-change` skill. Never tune against `evals/**/holdout*`.

## Commands

```bash
uv sync
uv run ruff check . && uv run ruff format --check . && uv run pytest -q
uv run uvicorn firstmerge_ai.main:app --reload --port 8000
```
