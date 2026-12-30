# FirstMerge

**From "I want to contribute" to your first merged pull request.**

Beginner issues exist, but most newcomers never get a PR merged. They pick repos where nobody replies, issues someone already claimed, or code they cannot find their way into. FirstMerge fixes those three failure points:

1. **Pick:** beginner issues ranked by how fast maintainers actually reply and how often they merge outside contributors' PRs. Claimed issues are flagged and never suggested, and repos closed to outsiders are shown dimmed with no issues.
2. **Understand:** a guided tour of the files and lines to look at, how the code flows, and a plan in plain steps. Every pointer is a real line citation, checked against the code at a fixed commit. Issues without a tour get a keyword page built without AI.
3. **Build and merge:** claim first, then write the fix yourself. FirstMerge tracks the PR and explains review comments in plain words.

FirstMerge **explains; it never writes your patch.** Maintainers reject AI-written drive-by PRs, and the learning should be yours.

**Live:** https://firstmerge-one.vercel.app · **Docs:** [the handbook](docs/README.md)

> Status: live since December 2026. Phases 0–6a are done: GitHub sync and repo health, the Pick screen, AI code tours checked against the code, Build and Merge with PR tracking and review explanations, an opt-in public profile, hardening (rate limits, CSP, privacy and deletion, logs, uptime checks, encrypted backups, a load test, an accessibility pass) and the zero-cost deployment. Since launch: a 3D globe on the Pick screen, page transitions, and a next step for every issue even without a tour. See [PLAN.md](PLAN.md) for scope and phases, and [DECISIONS.md](DECISIONS.md) for the reasoning behind each choice.

## How it works

```mermaid
flowchart LR
  subgraph Actions["GitHub Actions (cron)"]
    S[Sync every 4 h] --> B[Briefs] --> D[Deploy]
    S --> R[Review explainer]
  end
  S -- catalogue + profiles --> D
  B -- briefs --> D
  D --> V["Vercel: React app + static JSON"]
  S & R --> N[(Neon Postgres)]
  V -- "/api rewrite (signed-in only)" --> API["Render: Spring Boot API"]
  API --> N
  Visitor((Visitor)) --> V
```

Visitors read only static files, so they never wait for a sleeping server. Signed-in actions (GitHub login, PR tracking) reach the API through the same origin. Sync runs on a cron; Briefs and the review explainer start after each successful sync; Deploy starts after each Briefs run. Everything runs on free plans with no card and no subscription. Setup: [docs/DEPLOY.md](docs/DEPLOY.md).

## Stack

| Part | Technology | Runs on (free) |
|---|---|---|
| API and batch jobs | Java 21, Spring Boot 4.2, JdbcClient, Flyway, Spring Security OAuth2, Spring Session JDBC, Bucket4j | Render (web), GitHub Actions (jobs) |
| Database | PostgreSQL 17 | Neon |
| AI pipelines | Python 3.12, uv, httpx, Pydantic, BM25; Groq, Gemini and GitHub Models free tiers | GitHub Actions |
| Web app | React 19, Vite 8, TypeScript, Tailwind v4, TanStack Query, Zod, Motion, Shiki | Vercel Hobby |
| Tests | JUnit, Testcontainers, WireMock, pytest, Vitest, Testing Library; k6 and axe | GitHub Actions CI; k6 and axe are run by hand |

## Documentation

The [handbook](docs/README.md) explains every part of the system, for someone who has never seen it:

| Document | What it covers |
|---|---|
| [Product guide](docs/PRODUCT.md) | What each screen does, signed out and signed in, the AI's limits, privacy |
| [High-level design](docs/architecture/HLD.md) | Parts, data flows, deployment, security model, failure modes |
| [Design decisions](docs/architecture/DESIGN-DECISIONS.md) | Key choices and trade-offs, linked to the full [decision log](DECISIONS.md) |
| Low-level design | [API](docs/architecture/LLD-api.md) · [AI](docs/architecture/LLD-ai.md) · [Web](docs/architecture/LLD-web.md) · [Pipelines and ops](docs/architecture/LLD-pipelines.md) |
| [Learning system design](docs/LEARNING.md) | 39 system design concepts, from basics to advanced, each shown in FirstMerge's code, plus an interview walkthrough and exercises |
| [Developer guide](docs/DEVELOPMENT.md) | Setup, checks, change recipes |
| [Deploy](docs/DEPLOY.md) · [Runbook](docs/RUNBOOK.md) · [Accessibility](docs/ACCESSIBILITY.md) | Operating the live system |

## Repo health, measured

A repo is listed only if, looking at its last 60 PRs from the last 120 days:
- it is not archived or a fork, uses a supported stack, and had pushes in the last 45 days,
- at least 4 different outside contributors opened PRs, and at least one was merged,
- the median first reply from a maintainer was 7 days or less (bot comments do not count),
- it has at least 2 unassigned beginner issues, 500+ stars, and is over a year old.

On the live site, each repo's tier then comes from the sync's own health score over the last 90 days of PR history.

Curation code: [`ai/src/firstmerge_ai/curation.py`](ai/src/firstmerge_ai/curation.py). Latest results: [`data/curation-report.md`](data/curation-report.md).

## Measured

Every number links to the file it comes from.

**Code tours find the right file** ([brief-1.1.0, holdout](evals/results/briefs-brief-brief-1.1.0-holdout-2026-12-23.md), [BM25 baseline](evals/results/briefs-bm25-holdout-2026-12-23.md)). On 54 real beginner issues (BM25 scored 53), scored against the files the real fix changed:

| | recall@1 | recall@3 | recall@10 |
|---|---|---|---|
| FirstMerge tour | **0.630** | **0.685** | 0.722 |
| BM25 search baseline | 0.321 | 0.604 | **0.755** |

The tour's first file is right almost twice as often as search's. Search catches slightly more by its tenth result, but a newcomer starts at the first.

**Review explanations** ([review-1.1.0, holdout](evals/results/reviews-review-1.1.0-holdout-2026-12-24.md)):
- Shown for 16 of 17 answered reviews: each passed every check.
- Copied the reviewer's code in 0 of 7 reviews that had code.
- 90% of the reviewers' inline comments (26 of 29) are pointed to by an action.

**One API instance under Render free's limits** (0.1 CPU, 512 MB; [results](loadtest/results/2026-12-26-0.1cpu/summary.md), [method](loadtest/README.md)):
- Memory: 266 MiB at peak, 0 failed requests.
- Throughput: 24.6 requests a second on average while ramping from 1 to 20 users (catalogue queries plus `/livez`). The median is about 400 ms, and the p95 for catalogue queries is about 1.1 s, over the 1 s target.
- Rate limiting: a flood from one client gets 429s with `Retry-After`. But at 0.1 CPU the refusals still use the CPU, so allowed requests slow to about 6.5 s. Visitors are not affected: they read static files.
- Start: 99 s from container start to ready, which is why visitors only ever read static files.
- The same image at 1 CPU serves about 1,350 requests a second ([results](loadtest/results/2026-12-26-1cpu/summary.md)).

**Accessibility** ([how it was checked](docs/ACCESSIBILITY.md)):
- axe found 0 violations on every screen at desktop and phone widths on 26 December 2026. The globe and motion added since are not re-checked yet.
- The whole journey works with the keyboard alone.

## Run locally

```bash
cd api && ./mvnw -B verify                 # Java 21 + Docker
cd ai && uv sync && uv run pytest -q       # Python 3.12 + uv
cd web && npm ci && npm run dev            # Node 22
```

GitHub sign-in (optional, for PR tracking): create a GitHub OAuth App (Settings → Developer settings → OAuth Apps) with homepage `http://localhost:5173` and callback `http://localhost:5173/login/oauth2/code/github`. Export `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` and `GITHUB_TOKEN` in your shell, start Postgres on `localhost:5432` (database, user and password `firstmerge`) and run `cd api && ./mvnw spring-boot:run`. The Vite dev server forwards `/api`, `/oauth2` and `/login/oauth2` to the API, so the session cookie stays on one origin. The cookies are always `Secure`; Chrome and Firefox accept that on `http://localhost`, Safari may not, so test sign-in in Chrome or Firefox.

## License

MIT
