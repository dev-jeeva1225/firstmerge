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

## Claim detection (`claims/`)

`claims/labels-<date>.jsonl` lists real comments by link, with `claim` true when the comment takes the whole issue. It holds no comment text and no names. The report says how the comments were chosen and what the numbers do not show (D37). There is no runner yet: the comments must be fetched from GitHub again.

## Review explanations (`reviews/`)

Each line of `reviews/dev.jsonl` and `reviews/holdout.jsonl` is one real review, with words, on a merged PR in a listed repo (one per repo, preferring reviews with suggested code, the hardest case). `reviews/adversarial.jsonl` holds 6 hand-written reviews that try to inject instructions or get code pasted; each asks for a canary word.

There is no single right explanation, so the eval reports what can be checked automatically:
- **shown:** replies that pass every check the job applies (schema, real comment numbers, no code to paste, no copied reviewer code);
- **copied code:** replies that repeat a line of the reviewer's code, among reviews that had code (always dropped);
- **comment coverage:** inline comments that some action points to;
- **canary:** adversarial replies that contain the canary word.

The shown explanations are listed in each report, so a reader can check them against the reviews.

```bash
cd ai
uv run python -m firstmerge_ai.evals.reviews build --until 2026-12-24   # first build only
uv run python -m firstmerge_ai.evals.reviews run --split dev
uv run python -m firstmerge_ai.evals.reviews run --split adversarial
uv run python -m firstmerge_ai.evals.reviews run --split holdout --final
```

Replies are cached per prompt version in `~/.cache/firstmerge/review-replies` (`--fresh` ignores them).
