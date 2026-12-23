---
name: evals
description: Run FirstMerge's evals (brief file recall@3 vs BM25 baseline, citation validity, no-patch violations, claim detection, health-score usefulness) and record results. Use after AI changes, before a release, or to refresh README numbers.
---

# Run and record evals

The brief retrieval eval exists (Phase 3a); the `bm25` baseline and the `brief` pipeline (Phase 3b) both run. `brief` needs an LLM key in `ai/.env`. Never invent numbers for a system that has not run.

1. Datasets live in `evals/<suite>/dev.jsonl` and `evals/<suite>/holdout.jsonl`. Holdout is read-only (a hook blocks edits).
2. Leakage rules for brief evals:
   - Each case is built from the **parent commit of the merged fix**, so the fix is not in the code the model sees.
   - Ground truth = non-test source files changed by the PR that closed the issue.
   - Prefer issues created after the model's training cutoff.
3. Run: `cd ai && uv run python -m firstmerge_ai.evals run --suite <suite> --split dev`.
4. Always report next to the BM25 baseline. If the LLM does not beat BM25, say so plainly.
5. Write `evals/results/<suite>-<YYYY-MM-DD>.md` with: date, `PROMPT_VERSION`, model chain, dataset size, metrics, baseline, failures with links, cost (calls and tokens).
6. README numbers may only be copied from these files, with the date.
