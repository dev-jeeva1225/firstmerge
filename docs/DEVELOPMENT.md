# Developer guide

How to set up FirstMerge on your machine, run each part, make a change and ship it. Read [PRODUCT.md](PRODUCT.md) and [architecture/HLD.md](architecture/HLD.md) first if you are new.

## Contents

1. [Prerequisites](#1-prerequisites)
2. [First run](#2-first-run)
3. [Running each part](#3-running-each-part)
4. [Tests and checks](#4-tests-and-checks)
5. [Making a change](#5-making-a-change)
6. [Change recipes](#6-change-recipes)
7. [Rules that are easy to break](#7-rules-that-are-easy-to-break)
8. [Agent setup](#8-agent-setup)

## 1. Prerequisites

| Tool | Version | Used for |
|---|---|---|
| Java | 21 | API (`./mvnw` downloads Maven) |
| Docker | Any recent | Testcontainers in API tests, local Postgres, load test |
| Python | 3.12 | AI module |
| uv | Recent | Python packages and running modules |
| Node | 22 | Web app |
| gh | Recent | Optional: a GitHub token for sync and AI jobs (`gh auth token`) |

No account or key is needed to run the web app or the tests. The web app ships a real catalogue sample (60 repos, 1,309 issues) and a few tours and keyword pages in `web/public/data/` for local work.

## 2. First run

The fastest way to see the product:

```bash
cd web && npm ci && npm run dev     # http://localhost:5173
```

This shows Pick, Understand (for the sample briefs), Build and Privacy with the committed sample data. Merge and sign-in need the API.

The local numbers differ from the live site: the sample has 60 repos, while production exports the full catalogue every 4 hours.

## 3. Running each part

### API

```bash
cd api && ./mvnw -B verify            # build and run all tests (Docker must run)
```

To run the web server against a local database:

1. Start Postgres in Docker with the defaults from `application.yaml`: `localhost:5432`, database, user and password all `firstmerge`. Flyway creates the tables on start.
   ```bash
   docker run -d --name firstmerge-pg -p 5432:5432 -e POSTGRES_USER=firstmerge \
     -e POSTGRES_PASSWORD=firstmerge -e POSTGRES_DB=firstmerge postgres:17-alpine
   ```
2. For sign-in, create a GitHub OAuth App with homepage `http://localhost:5173` and callback `http://localhost:5173/login/oauth2/code/github`. Export `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` in your shell.
3. Run `cd api && ./mvnw spring-boot:run`. It is ready when `curl -s localhost:8080/livez` answers. Tracking a PR also needs `GITHUB_TOKEN` (for example `export GITHUB_TOKEN=$(gh auth token)`), and the PR's repo must be in your local `repo` table, which starts empty. The `sync` job below fills it. All 315 repos take about 2 hours, so point `FIRSTMERGE_REPOS_FILE` at a shorter copy of `data/repos.json` for a quick start.

The Vite dev server forwards `/api`, `/oauth2` and `/login/oauth2` to the API, so cookies stay on one origin. Test sign-in in Chrome or Firefox: the cookies are always `Secure`, and Safari may refuse them on `http://localhost`.

Batch jobs use the same jar with `--firstmerge.job=<name>` (`sync`, `track` or `export`) and `--spring.main.web-application-type=none`. The jobs and their settings are in [architecture/LLD-api.md](architecture/LLD-api.md).

### AI module

```bash
cd ai && uv sync
uv run python -m firstmerge_ai.curation ../data/candidates.txt --out ../data   # refresh the repo list
uv run python -m firstmerge_ai.evals --help                                     # brief eval harness (build, run)
uv run python -m firstmerge_ai.evals.reviews --help                             # review explainer eval
uv run python -m firstmerge_ai.brief.batch --help                               # briefs job
uv run python -m firstmerge_ai.review.batch --help                              # reviews job (needs the Neon secrets)
```

LLM keys come from the environment or a git-ignored `ai/.env`. Never commit that file, print it, or paste a key into chat. Without keys, keyword pages and BM25 evals still work. Details: [architecture/LLD-ai.md](architecture/LLD-ai.md).

### Everything at once

The `run-local` skill in `.claude/skills/` starts Postgres, the API, the FastAPI health service (`ai/`, port 8000) and the web app, and checks each is healthy.

## 4. Tests and checks

These are the same checks CI runs (`.github/workflows/ci.yml`):

```bash
(cd api && ./mvnw -B verify)
(cd ai && uv run ruff check . && uv run ruff format --check . && uv run pytest -q)
(cd web && npm run lint && npm test && npm run build)
```

| CI job | What it runs |
|---|---|
| API (build, tests) | Maven verify with Testcontainers Postgres and WireMock for GitHub |
| AI (lint, tests) | ruff lint and format check, pytest |
| Web (types, lint, build) | oxlint, Vitest, then `tsc -b` and the Vite build. The 150 kB bundle budget is not checked by CI: read the build output |
| Secret scan (gitleaks) | Full history scan with `.gitleaks.toml` |
| Agent hooks (guard tests) | Tests for the hook that blocks secret files, edits to applied migrations and edits to holdout eval sets |

To check the production headers and CSP locally: `cd web && npm run build && npm run preview`. `vite preview` serves the headers from `vercel.json`; the dev server does not.

CodeQL (`.github/workflows/codeql.yml`) also runs on every PR and weekly, for Java, Python and TypeScript.

## 5. Making a change

1. Read the module's `CLAUDE.md` (`api/`, `ai/`, `web/`) and the relevant LLD.
2. Create a branch from `main`: `feat/...`, `fix/...`, `docs/...`, `test/...`, `ci/...`, `chore/...` or `refactor/...`.
3. Write the test first, then the code. Keep one concern per change.
4. Run the checks above. Do not open a PR with red checks.
5. If the change alters architecture or AI behaviour, add a `DECISIONS.md` entry: what, why, alternatives, interview answer.
6. Commit with Conventional Commits (`feat:`, `fix:`, ...). The body explains why.
7. Open a PR. `main` is protected: never push to it directly and never force-push.

## 6. Change recipes

| I want to... | Do this | Read |
|---|---|---|
| Add an API endpoint | Add a rate-limit rule, cover it in delete-my-data if it stores user data, return ProblemDetail errors, log with the request id and never log tokens | [LLD-api.md](architecture/LLD-api.md) |
| Change the schema | Add a new Flyway migration. Never edit one already on `main`. Use the `new-migration` skill | [LLD-api.md](architecture/LLD-api.md) |
| Change a prompt or retrieval | Bump `PROMPT_VERSION`, run dev evals, commit the results. Never tune on holdout. Use the `prompt-change` skill | [LLD-ai.md](architecture/LLD-ai.md) |
| Change the catalogue format | Bump `ExportJob.SCHEMA_VERSION` and `SCHEMA_VERSION` in `web/src/lib/catalog.ts`, only for a shape old clients cannot read. First ship a client that accepts both versions: a web deploy reuses the last Sync's file | [LLD-api.md](architecture/LLD-api.md), [LLD-web.md](architecture/LLD-web.md) |
| Change the brief format | Bump `SCHEMA_VERSION` in `store.py` and `BRIEF_SCHEMA_VERSION` in `web/src/lib/brief.ts` together | [LLD-ai.md](architecture/LLD-ai.md) |
| Add a screen | Add the route in `route.ts`, a lazy chunk in `chunks` in `App.tsx`, and the path in `vercel.json` | [LLD-web.md](architecture/LLD-web.md) |
| Store or send new user data | Update the privacy page in the same PR | [PRODUCT.md](PRODUCT.md#8-data-privacy-and-deletion) |
| Add an animation | Use transform and opacity; stop it under `prefers-reduced-motion` | [LLD-web.md](architecture/LLD-web.md) |
| Add a workflow step with a secret | Set the secret only on that step; pin third-party actions by SHA | [LLD-pipelines.md](architecture/LLD-pipelines.md) |
| Turn a scheduled job on or off | Set its `*_ENABLED` repository variable | [LLD-pipelines.md](architecture/LLD-pipelines.md) |
| Handle an incident | Follow the runbook | [RUNBOOK.md](RUNBOOK.md) |

## 7. Rules that are easy to break

- **Zero cost.** No service, dependency or API that needs a card or a paid plan. No keep-alive pings.
- **Visitors never call the API.** Anonymous pages read static JSON. Prefetch must never call the API.
- **Never `dangerouslySetInnerHTML`.** Data comes from strangers and from an LLM.
- **No `unsafe-inline` in the CSP.** Set styles through React's `style` prop.
- **Main chunk under 150 kB gzip.** Import Motion from `motion/react-m` and Zod from `zod/mini`.
- **AI never writes the patch.** Do not weaken the validator to make a number go up.
- **Honest numbers.** README metrics come only from `evals/results/` and `loadtest/results/`.
- **Never commit `web/public/data/profiles/`.** It holds real users' data.
- **Applied migrations are frozen.** Add a new one instead.

## 8. Agent setup

The project was built with Claude Code, and its agent setup is part of the repo:

| Path | What |
|---|---|
| `CLAUDE.md`, `*/CLAUDE.md` | Project and module rules |
| `.claude/skills/` | `verify`, `ship-pr`, `curate`, `new-migration`, `prompt-change`, `evals`, `phase-close`, `run-local` |
| `.claude/agents/` | `reviewer`, `ai-auditor`, `security-auditor` |
| `.claude/hooks/guard.py` | Blocks reading or writing secret files, editing applied migrations and editing holdout eval sets |
| `.claude/hooks/format.py` | Formats Python after edits |

A human contributor can ignore these files, but the rules in the `CLAUDE.md` files apply to everyone.
