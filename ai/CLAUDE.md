# ai/ (Python AI service and pipelines)

Owns everything that reads code or calls an LLM: repo curation, the brief pipeline (clone at a pinned commit, index, retrieve, generate, validate), the review explainer, and evals.

## Stack

Python 3.12, uv, FastAPI, Pydantic v2, httpx, pytest, ruff. Later: tree-sitter, sentence-transformers (`all-MiniLM-L6-v2`, run locally), rank-bm25.

## Planned layout

```
src/firstmerge_ai/
  main.py            FastAPI app (health only; the review explainer runs as a batch job, D24)
  curation.py        repo scoring and gates
  llm/               the only LLM client: Groq -> Gemini -> GitHub Models -> Ollama, daily budget, retries
  prompts/           versioned prompt files + PROMPT_VERSION (brief_v1.md)
  brief/             context (BM25 + outlines), schema, validate (citations, no-patch), pipeline,
                     store (static JSON on the `data` branch), batch (the Actions job),
                     keyword (likely files without an LLM, D21)
  review/            review explainer (D24): schema, explain (prompt + checks: no patch, no copied
                     reviewer code, real comment numbers), batch (the Actions job, writes only
                     the `review_explanation` table)
  github.py          GitHub token + GraphQL helper (token never printed)
  evals/             brief eval: dataset builder, tarball source fetch, BM25 baseline, metrics
```

## Rules

- Follow the AI product rules in the root `CLAUDE.md`. In short: no patches, verified citations, prompts versioned, schema-validated output, untrusted text delimited.
- Type hints everywhere; Pydantic models for every LLM input and output.
- Network calls: explicit timeouts, retries with backoff, and no secrets in logs or exceptions.
- Run untrusted repos as data only: never run their build, scripts or hooks. Fetch source through `evals/source.py` (GitHub tarball, candidate files only, unsafe paths and links skipped). If a clone is ever needed: `--depth 1`, hooks disabled, no submodules.
- Tests never call real LLMs or GitHub. Use recorded fixtures; live checks go behind an env flag.
- Prompt or retrieval changes: use the `prompt-change` skill. Never tune against `evals/**/holdout*`.

## Commands

```bash
uv sync
uv run ruff check . && uv run ruff format --check . && uv run pytest -q
uv run uvicorn firstmerge_ai.main:app --reload --port 8000
uv run python -m firstmerge_ai.evals run --suite briefs --split dev --system bm25
uv run python -m firstmerge_ai.evals run --suite briefs --split dev --system brief --workers 1 --limit 20
uv run python -m firstmerge_ai.brief.batch --catalog ../web/public/data/catalog.json --store ../.briefs --max-new 3 --dry-run
uv run python -m firstmerge_ai.evals.reviews run --split dev        # review explainer eval
FIRSTMERGE_DB_URL=postgresql://... uv run python -m firstmerge_ai.review.batch --max-new 5 --dry-run
```

LLM keys go in `ai/.env` (copy `ai/.env.example`; git-ignored). Never read, print or commit it.
