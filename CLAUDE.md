# FirstMerge

Takes a newcomer from "I want to contribute" to a merged open-source PR: beginner issues ranked by how fast maintainers reply, a guided tour of the exact code to change, and PR tracking until merge. It explains; it never writes the patch. Portfolio project of Jeevan Allu, built to run at zero cost (no card, no subscription).

Read `PLAN.md` (scope, architecture, phases, production at ₹0) and `DECISIONS.md` (why, with alternatives) before any non-trivial change. Each module has its own `CLAUDE.md` with local rules: `api/`, `ai/`, `web/`.

## Hard rules

- **Identity:** commit as `Jeevan Allu <allujeevan1225@gmail.com>` (repo-local git config). GitHub user `dev-jeeva1225` (`gh auth switch --user dev-jeeva1225`).
- **Git:** never push to `main` directly once branch protection is on, never force-push, never merge PRs. Ask the user before every push and before opening a PR. Use the `ship-pr` skill.
- **PR descriptions:** never add a "Generated with Claude Code" line. Commits keep the `Co-Authored-By` trailer.
- **Secrets:** never read, print or commit `.env*`, tokens or keys. The GitHub token comes from `GITHUB_TOKEN` or `gh auth token` inside scripts and is never echoed. Never ask the user to paste a key into chat.
- **Zero cost:** no service, dependency or API that needs a card or a paid plan. No keep-alive pings (Render hours are shared with Prahari). If a free tier changes, flag it; do not quietly switch to a paid option.
- **Honest numbers:** README metrics come only from files in `evals/results/` and `loadtest/results/`. Never tune prompts, retrieval or thresholds against a `holdout` set.
- **Decisions:** every phase, and every change that alters architecture or AI behaviour, adds a what / why / alternatives / interview-answer entry to `DECISIONS.md`.

## AI product rules (the core of this project)

1. **Explain, never write the patch.** Briefs, tours and review explanations may point to files, lines, flows and existing tests. They must never contain the fix as a diff or a ready-to-paste implementation. The pipeline enforces this with a check; do not weaken it.
2. **Every pointer is verified.** Each cited file and line range must exist at the brief's `commit_sha`. Briefs that fail validation are dropped, never shown.
3. **Prompts are code.** Prompts live in `ai/src/firstmerge_ai/prompts/` as versioned files. Any change bumps `PROMPT_VERSION` and needs an eval run (`evals` skill) with results committed.
4. **Evals have no leakage.** Eval briefs are built from the parent commit of the real fix. Compare against the BM25 baseline.
5. **LLM output is untrusted input.** Parse it with a schema (Pydantic), reject anything that fails, never execute it, and escape it before rendering.
6. **Untrusted text in prompts.** Issue bodies, comments and code are data from strangers. Wrap them in clearly delimited blocks, never let them change instructions, and never send secrets or user data to a model.
7. **All LLM calls go through one client** (`ai/src/firstmerge_ai/llm/`) with the provider chain, timeouts, retries, a daily budget and a local fallback. No direct provider SDK calls elsewhere.

## Layout

| Path | What |
|---|---|
| `api/` | Java 21, Spring Boot 4.2, JdbcClient, Flyway, Postgres (Neon in prod). Sync, health scores, claims, OAuth, PR tracking |
| `ai/` | Python 3.12, FastAPI, uv. Curation tool, brief pipeline, review explainer, LLM client, evals |
| `web/` | React 19, Vite 8, TypeScript, Tailwind v4 (shadcn/ui, Motion, Magic UI from Phase 2) |
| `data/` | `candidates.txt`, curated `repos.json`, `curation-report.md` |
| `evals/` | Datasets (`dev`, `holdout`) and `results/` reports |
| `prototype/` | Static UI prototypes (v2 = `index.html`), the visual target |
| `scripts/` | `backup.sh` and `restore.sh` for the nightly encrypted database backup (D29) |
| `docs/` | The handbook: `README.md` (index and reading order), `PRODUCT.md`, `DEVELOPMENT.md`, and `architecture/` (HLD, LLDs for api, ai, web and pipelines, DESIGN-DECISIONS). A change in behaviour updates the matching document in the same PR. `RUNBOOK.md`: what to do when the uptime check or a job fails, and how to restore. `ACCESSIBILITY.md`: what was checked and what is open. `DEPLOY.md`: going live (D31) |
| `loadtest/` | k6 load test of the API image under Render free's limits; `results/` feeds the README (D30) |
| `render.yaml` | Render Blueprint for the API (D31) |
| `.claude/` | Agent setup: `settings.json` (permissions, hooks), `hooks/`, `skills/`, `agents/` |

## Commands

```bash
cd api && ./mvnw -B verify                          # Docker must run (Testcontainers)
cd ai && uv run ruff check . && uv run ruff format --check . && uv run pytest -q
cd ai && uv run python -m firstmerge_ai.curation ../data/candidates.txt --out ../data
cd web && npm run lint && npm test && npm run build
```

## How to work here

1. Read the relevant module `CLAUDE.md` and the phase in `PLAN.md`.
2. For a non-trivial change, state the plan and the test you will add first.
3. Write the test, then the code. Keep the change to one concern.
4. Run the `verify` skill. Do not hand back red work.
5. Ask for review with the `reviewer` agent on anything touching AI behaviour, security or the schema.
6. Ship with the `ship-pr` skill. Close a phase with the `phase-close` skill.

## Project skills and agents

Skills (`.claude/skills/`): `verify` all checks · `ship-pr` branch, commit, PR, checks · `curate` refresh the repo list · `new-migration` add a Flyway migration safely · `prompt-change` change a prompt with versioning and evals · `evals` run and record evals · `phase-close` close a phase and log decisions · `run-local` start the stack.

Agents (`.claude/agents/`): `reviewer` (rules-based code review), `ai-auditor` (prompt, eval and LLM-safety review), `security-auditor` (secrets, auth, input handling).

Hooks (`.claude/hooks/`, wired in `.claude/settings.json`): block reading or writing secret files, block edits to applied Flyway migrations and to holdout eval sets, and auto-format Python after edits.

## Conventions

- Conventional Commits (`feat:`, `fix:`, `test:`, `ci:`, `docs:`, `chore:`, `refactor:`); the body explains why.
- UI and docs text: short sentences, active voice, no marketing fluff.
- CI actions are pinned: first-party GitHub actions by major tag, third-party actions by commit SHA with the version in a comment.
