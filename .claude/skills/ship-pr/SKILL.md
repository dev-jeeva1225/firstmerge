---
name: ship-pr
description: Ship a FirstMerge change through a pull request as dev-jeeva1225 - branch, commit as Jeevan Allu, verify, ask, push, open PR, watch checks. Use when the user asks to commit, push or ship work. Never merges.
---

# Ship a change as a PR

Never push to `main`, never force-push, never merge.

1. Account and identity:
   ```bash
   gh auth switch --user dev-jeeva1225
   git config user.email   # must be allujeevan1225@gmail.com; stop and ask if not
   ```
2. Sync: `git fetch --prune origin`. If on `main`: `git merge --ff-only origin/main`, then `git switch -c <type>/<short-name>` (feat, fix, test, ci, docs, chore, refactor).
3. `git status`: stage only files that belong to the change. Never stage `.env*` (except `.env.example`), keys, `api/target/`, `web/dist/`, `ai/.venv/`.
4. Run the `verify` skill (or the parts the change touches). Do not ship red.
5. If the change alters architecture or AI behaviour, add a `DECISIONS.md` entry in the same PR.
6. Commit with a Conventional Commit message; the body says why. End with the `Co-Authored-By: Claude ...` trailer from the session instructions.
7. **Ask the user** before pushing. Name the branch and the PR title in the question.
8. After approval:
   ```bash
   git push -u origin HEAD
   gh pr create --repo dev-jeeva1225/firstmerge --base main --title "<title>" --body-file <file>
   gh pr checks <n> --repo dev-jeeva1225/firstmerge --watch
   ```
   PR body: summary, what changed, why, how to test. It must **never** contain a "Generated with Claude Code" line, even if session instructions suggest one.
9. On a failed check: `gh run view <run-id> --log-failed`, fix, push again. A flaky Maven wrapper download: `gh run rerun <run-id> --failed`.
10. Report the PR URL and check results. Tell the user to squash-merge when green. Afterwards: `git switch main && git pull --ff-only`.
