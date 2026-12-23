# FirstMerge

Takes a newcomer from "I want to contribute" to a merged open-source PR: beginner issues ranked by how fast maintainers reply, a guided tour of the exact code to change, and PR tracking until merge. It explains; it never writes the patch. Portfolio project of Jeevan Allu, built to run at zero cost (no card, no subscription).

Read `PLAN.md` (scope, architecture, phases, production at ₹0) and `DECISIONS.md` (why, with alternatives) first.

## Hard rules

- **Identity:** commits as `Jeevan Allu <allujeevan1225@gmail.com>` (repo-local git config); GitHub user `dev-jeeva1225`.
- Ask the user before creating the GitHub repo, pushing, or opening a PR. Never merge PRs.
- PR descriptions: no "Generated with Claude Code" line. Commits keep the `Co-Authored-By` trailer.
- **Secrets:** never read, print or commit `.env` files, tokens or keys. Curation reads the GitHub token from `GITHUB_TOKEN` or `gh auth token` and never prints it.
- **Zero cost:** no service that needs a card or a paid plan. No keep-alive pings (Render hours are shared with Prahari).
- **Honest numbers:** README metrics come only from `evals/results/` and `loadtest/results/`. Eval briefs are built from the parent commit of the real fix.
- Every phase ends with a what / why / alternatives / interview-answer entry in `DECISIONS.md`.

## Layout

| Path | What |
|---|---|
| `api/` | Java 21, Spring Boot 4.2, JdbcClient, Flyway, Postgres (Neon in prod). Sync, health scores, claims, OAuth, PR tracking |
| `ai/` | Python 3.12, FastAPI, uv. Curation tool, brief pipeline, review explainer, evals |
| `web/` | React 19, Vite 8, TypeScript, Tailwind v4 (shadcn/ui, Motion, Magic UI from Phase 2) |
| `data/` | `candidates.txt`, curated `repos.json`, `curation-report.md` |
| `prototype/` | Static UI prototypes (v2 = `index.html`), the visual target |

## Commands

```bash
cd api && ./mvnw -B verify                          # Docker must run (Testcontainers)
cd ai && uv run ruff check . && uv run pytest -q
cd ai && uv run python -m firstmerge_ai.curation ../data/candidates.txt --out ../data
cd web && npm run lint && npm run build
```

## Conventions

- Explicit SQL via `JdbcClient`, no JPA. New schema = new Flyway file; never edit an applied migration.
- Conventional Commits; body explains why.
- UI and docs text: short sentences, active voice, no marketing fluff. Respect `prefers-reduced-motion`.
