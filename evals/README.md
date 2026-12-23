# Evals

Honest numbers for FirstMerge's AI. README metrics are copied only from `results/`.

## Brief retrieval (`briefs/`)

Each line of `briefs/dev.jsonl` and `briefs/holdout.jsonl` is one closed beginner issue that a single merged PR fixed:

- `title`, `body`: the issue as a newcomer would read it.
- `base_sha`: the fix PR's base commit. The code at this commit does not contain the fix.
- `gold_files`: the non-test source files the fix changed that already existed at `base_sha`.

A system passes a case when one of its top 3 suggested files is a gold file (recall@3). The rules behind the set are in `DECISIONS.md` (D16).

```bash
cd ai
uv run python -m firstmerge_ai.evals build --until 2026-12-23 --rewrite-holdout   # first build only
uv run python -m firstmerge_ai.evals run --suite briefs --split dev --system bm25
uv run python -m firstmerge_ai.evals run --suite briefs --split dev --system brief --workers 1
```

- `briefs/manifest.json` records how the set was built (dates, repo list, counts).
- `build` refuses to overwrite an existing holdout unless `--rewrite-holdout` is passed. Use it only while the holdout has never produced a reported number.
- **Holdout is read-only.** Never tune a prompt, a retriever or a threshold against it. A hook blocks edits to it. Run it only to report final numbers.
- The `brief` system needs at least one LLM key in `ai/.env` (see `ai/.env.example`). It refuses the holdout split unless `--final` is passed.
- Source snapshots are cached in `~/.cache/firstmerge/src` (set `FIRSTMERGE_CACHE` to move it).
