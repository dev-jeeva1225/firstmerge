---
name: curate
description: Refresh FirstMerge's curated repo list from live GitHub data - optionally widen candidates, run the curation tool, review the report for gamed or wrong entries, and summarise changes. Use when asked to update, audit or expand the repo list, or weekly.
---

# Refresh the curated repo list

The GitHub token comes from `gh auth token` inside the tool. Never print it.

1. Optional, widen candidates (append, then dedupe):
   ```bash
   gh search repos --topic=<topic> --good-first-issues=">=3" --stars=">=500" --updated=">$(date -v-45d +%F)" --archived=false --limit 100 --json fullName --jq '.[].fullName' >> data/candidates.txt
   sort -u data/candidates.txt -o data/candidates.txt
   ```
2. Check the budget: `gh api rate_limit --jq .resources.graphql` (each repo costs about 1 point).
3. Run it in the background (about 3 s per repo):
   ```bash
   cd ai && uv run python -m firstmerge_ai.curation ../data/candidates.txt --out ../data
   ```
4. Review `data/curation-report.md` like a sceptical maintainer:
   - Top entries with very young history, instant replies and ~100% merge rates may be contribution farms. Open two of their recent merged PRs before trusting them.
   - Stack labels must match the build files. Report repos whose stack looks wrong.
   - Count per stack (Java, Spring Boot, Python, FastAPI, TypeScript, React). Flag thin stacks.
5. Compare with the previous `data/repos.json` (`git diff --stat data/`): list repos added and removed, with reasons from the report.
6. Never hand-edit `repos.json`. To exclude a repo permanently, add it to `data/denylist.txt` with a one-line reason (create the file and teach the tool to read it if it does not exist yet).
7. Ship with the `ship-pr` skill; the PR body lists added and removed repos.
