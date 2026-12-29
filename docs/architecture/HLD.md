# FirstMerge: high-level design

This document describes FirstMerge's system as a whole: its parts, how data moves between them, where each part runs, and the qualities the design protects. Each part has its own low-level design:

| Part | Low-level design |
|---|---|
| Spring Boot API and batch jobs (`api/`) | [LLD-api.md](LLD-api.md) |
| Python AI pipelines and evals (`ai/`) | [LLD-ai.md](LLD-ai.md) |
| React web app (`web/`) | [LLD-web.md](LLD-web.md) |
| GitHub Actions, deployment and operations | [LLD-pipelines.md](LLD-pipelines.md) |

The reasoning behind each choice is summarised in [DESIGN-DECISIONS.md](DESIGN-DECISIONS.md) and recorded in full in [DECISIONS.md](../../DECISIONS.md). The user-facing behaviour is in [PRODUCT.md](../PRODUCT.md).

## Contents

1. [Goals and constraints](#1-goals-and-constraints)
2. [System context](#2-system-context)
3. [Containers](#3-containers)
4. [The core idea: two paths](#4-the-core-idea-two-paths)
5. [Data flows](#5-data-flows)
6. [Data stores](#6-data-stores)
7. [Deployment view](#7-deployment-view)
8. [Quality attributes](#8-quality-attributes)
9. [Security model](#9-security-model)
10. [Failure modes](#10-failure-modes)
11. [Repository layout](#11-repository-layout)
12. [Limits and future work](#12-limits-and-future-work)

## 1. Goals and constraints

**Functional goals**

- Rank beginner issues in a curated set of repos by how maintainers treat newcomers.
- Give a guided, verified tour of the code each issue touches, without writing the fix.
- Follow a user's PR to merge and explain reviews in plain words.
- Give contributors an opt-in public profile of verified merges.

**Constraints that shape the architecture**

| Constraint | Consequence |
|---|---|
| Zero cost: no card, no paid plan | Free tiers only: Render (API), Neon (Postgres), Vercel Hobby (site), GitHub Actions (all batch work), free LLM tiers. |
| Render free sleeps after 15 minutes and starts in about a minute | Anonymous visitors must never call the API. |
| Render free is 0.1 CPU and 512 MB | No heavy work in the web server. Sync, AI and exports run as jobs elsewhere. |
| Render free hours are shared with another project | No keep-alive pings. |
| Free LLM quotas are small and change without notice | AI runs in batch jobs with daily budgets and a provider fallback chain. The product must work when every provider is down. |
| Maintainers dislike AI-written PRs | The AI explains and is checked; it never produces a patch. |

## 2. System context

```mermaid
flowchart LR
  V((Visitor)) -->|"browse, read tours"| FM[FirstMerge]
  U((Signed-in user)) -->|"track PRs, profile"| FM
  M((Maintainer)) -->|"opt-out request"| FM
  FM -->|"GraphQL and REST, app token"| GH[GitHub]
  FM -->|"OAuth sign-in, no scope"| GH
  FM -->|"public issue, code and review text"| LLM["Free LLM providers<br/>Groq, Gemini, GitHub Models"]
```

FirstMerge depends on two external systems:

- **GitHub** is the source of every fact: repos, issues, comments, PR history, reviews and code. FirstMerge reads it with its own token and uses GitHub OAuth only to know who a user is.
- **LLM providers** receive only public text. No user data is ever sent to a model.

## 3. Containers

```mermaid
flowchart TB
  subgraph Browser
    WEB["React app<br/>Vite, TanStack Query, Zod"]
  end
  subgraph Vercel["Vercel Hobby: CDN"]
    STATIC["index.html, JS chunks<br/>/data/catalog.json<br/>/data/briefs/...<br/>/data/profiles/..."]
    RW["Rewrite /api, /oauth2,<br/>/login/oauth2"]
  end
  subgraph Render["Render free"]
    API["Spring Boot API<br/>web mode"]
  end
  subgraph Neon["Neon free"]
    DB[("Postgres 17")]
  end
  subgraph Actions["GitHub Actions"]
    SYNC["Sync job<br/>same jar, job mode"]
    BRIEF["Briefs job<br/>Python"]
    REV["Reviews job<br/>Python"]
    DEP["Deploy job<br/>Vercel CLI"]
    OPS["Backup and Uptime"]
  end
  DATA[("git branch: data<br/>briefs JSON")]

  WEB -->|"static GET"| STATIC
  WEB -->|"signed-in only"| RW --> API
  API --> DB
  SYNC --> DB
  SYNC -->|"catalog artifact"| BRIEF
  BRIEF --> DATA
  REV --> DB
  DATA --> DEP
  SYNC -->|"catalog, profiles artifact"| DEP
  DEP --> STATIC
  OPS --> DB
  OPS -->|"checks"| STATIC
```

| Container | Technology | Responsibility |
|---|---|---|
| Web app | React 19, Vite 8, TypeScript, Tailwind v4 | The four screens. Reads static JSON. Calls the API only when signed in. |
| Static hosting | Vercel Hobby | Serves the built app and data files from a CDN. Rewrites API paths to Render on the same origin. Sets the CSP and security headers. |
| API (web mode) | Java 21, Spring Boot 4.2, JdbcClient | GitHub sign-in, sessions, PR tracking, profiles, delete-my-data, a small public catalogue API. |
| API (job mode) | The same jar with `--firstmerge.job=...` | Sync from GitHub, health scores, claims, the static export, PR refresh. Runs in Actions, not on Render. |
| Database | Neon Postgres 17 | Repos, issues, PR history, health, users, sessions, tracked PRs, review explanations. |
| Briefs job | Python 3.12 | Builds code tours with one checked LLM call each, and keyword pages without an LLM. Writes JSON to the `data` branch. |
| Reviews job | Python 3.12 | Explains new reviews on tracked PRs and writes them to the database. |
| Deploy job | Vercel CLI in Actions | Assembles code, catalogue, profiles and briefs, then publishes the site. |
| Backup and Uptime jobs | Bash, Python | Encrypted nightly database dump; a daily check that opens and closes a GitHub issue. |

## 4. The core idea: two paths

The design splits all traffic into two paths.

```mermaid
flowchart LR
  subgraph Read["Read path: anonymous, instant, free"]
    direction LR
    V((Visitor)) --> CDN["Vercel CDN<br/>static JSON"]
  end
  subgraph Write["Write path: signed-in, may wake the server"]
    direction LR
    S((Signed-in user)) --> RW2["Same-origin rewrite"] --> API2["Render API"] --> DB2[("Neon")]
  end
  subgraph Batch["Batch path: scheduled, off the request path"]
    direction LR
    CRON["Actions cron"] --> JOBS["Sync, Briefs, Reviews"] --> OUT["DB, data branch, artifacts"]
  end
```

- **Read path.** Everything a visitor sees is precomputed into static files: the catalogue, tours, keyword pages and public profiles. A CDN serves them. The server never wakes for a visitor, and the cost does not grow with traffic.
- **Write path.** Only per-user actions (sign-in, tracking a PR, profile switch, deletion) reach the API. The browser calls it only when a hint cookie says a session may exist.
- **Batch path.** Slow or quota-bound work runs on a schedule in GitHub Actions: syncing GitHub, building tours, explaining reviews, deploying.

This split answers the main constraints at once: a sleeping free server, a 0.1 CPU limit, small LLM quotas and zero cost ([D11](../../DECISIONS.md#d11-static-read-path-for-anonymous-users), [D13](../../DECISIONS.md#d13-the-sync-runs-as-a-job-in-github-actions-not-inside-the-web-server), [D21](../../DECISIONS.md#d21-every-issue-gets-an-understand-page-tour-first-best-match-keyword-pages-no-on-demand-tours)).

## 5. Data flows

### 5.1 The scheduled chain

```mermaid
sequenceDiagram
  autonumber
  participant Cron as Actions cron
  participant Sync as Sync job (jar)
  participant GH as GitHub
  participant DB as Neon
  participant Br as Briefs job
  participant LLM as LLM chain
  participant D as data branch
  participant Rv as Reviews job
  participant Dep as Deploy job
  participant V as Vercel

  Cron->>Sync: every 4 hours
  Sync->>GH: GraphQL: repos, issues, PRs, comments
  Sync->>DB: upsert, health scores, claims
  Sync->>GH: refresh tracked PRs (track step)
  Sync->>DB: tracked PR state and reviews
  Sync->>Sync: export catalog.json and profiles
  Sync-->>Br: on success (workflow_run)
  Sync-->>Rv: on success (workflow_run)
  Br->>GH: repo tarballs at a commit
  Br->>LLM: one call per tour
  Br->>Br: validate, drop bad tours
  Br->>D: commit tours and keyword pages
  Rv->>DB: read new reviews
  Rv->>LLM: explain
  Rv->>DB: write review_explanation
  Br-->>Dep: on completion, unless cancelled (workflow_run)
  Dep->>Dep: code from main, catalogue from Sync artifact, briefs from data
  Dep->>V: vercel deploy --prebuilt --prod
  Dep->>V: delete old deployments, check live site
```

### 5.2 A visitor opens a tour

```mermaid
sequenceDiagram
  participant B as Browser
  participant CDN as Vercel CDN
  B->>CDN: GET / (app shell, main chunk)
  B->>CDN: GET /data/catalog.json
  B->>CDN: GET /data/briefs/ready.json
  Note over B: Pick: rank repos, choose best issue
  B->>CDN: hover a link: prefetch chunk and tour file
  B->>CDN: GET /data/briefs/owner__repo/123.json
  Note over B: Validate with Zod, colour code with Shiki, render as text nodes
```

No request in this flow reaches Render or Neon.

### 5.3 A user tracks a PR

```mermaid
sequenceDiagram
  participant B as Browser
  participant V as Vercel rewrite
  participant A as API (Render)
  participant GH as GitHub
  participant DB as Neon
  B->>V: Sign in with GitHub
  V->>A: /oauth2/authorization/github
  A-->>B: redirect to GitHub (no scope, PKCE)
  B->>A: callback with code
  A->>GH: exchange code, read public profile
  A->>DB: upsert app_user, create session
  A-->>B: session cookie, fm_signed_in hint
  B->>A: POST /api/me/prs (CSRF header)
  A->>A: check link, listed repo, rate limit
  A->>GH: read PR with app token
  A->>A: check author is this user, under 10 PRs
  A->>DB: insert tracked_pr
  A-->>B: PR timeline
```

The user's OAuth token is used once to read the profile and is never stored. All PR reads use the app's own token, because the data is public.

## 6. Data stores

| Store | What it holds | Written by | Read by |
|---|---|---|---|
| Neon Postgres | Repos, issues, PR history, prior contributors, health, sync runs, users, sessions, tracked PRs, review explanations | Sync job, API, Reviews job | API, Sync job, Reviews job, Backup job |
| `data` branch | `briefs/index.json`, `ready.json`, one JSON per tour, keyword pages | Briefs job only (ruleset blocks deletion and force-push) | Deploy job |
| Actions artifacts | `catalog.json` and `profiles/` (2 days), encrypted backups (14 days) | Sync job, Backup job | Deploy job, a human restoring |
| Vercel deployment | The built site plus all static data | Deploy job | Visitors |
| Browser storage | Chosen stacks, checklist ticks, confetti seen, sign-in return path | Web app | Web app |

The ER diagram and table details are in [LLD-api.md](LLD-api.md). The file layouts are in [LLD-ai.md](LLD-ai.md) and [LLD-web.md](LLD-web.md).

Why profiles are never in git: they are user data. An artifact expires, but a commit stays in history after "delete my data" ([D31](../../DECISIONS.md#d31-deploy-the-site-built-in-actions-the-api-from-a-blueprint-settings-checked-at-start-phase-6a)).

## 7. Deployment view

```mermaid
flowchart LR
  subgraph GitHubCloud["GitHub"]
    REPO["repo: main and data"]
    GHA["Actions runners"]
    ART["artifacts"]
  end
  subgraph VercelCloud["Vercel"]
    PROD["production deployment<br/>firstmerge-one.vercel.app"]
  end
  subgraph RenderCloud["Render, Singapore"]
    SVC["Docker web service<br/>free, health check /livez"]
  end
  subgraph NeonCloud["Neon, Singapore"]
    PG[("Postgres 17")]
  end
  REPO -->|"push to main, api/**"| SVC
  GHA --> PG
  GHA --> ART
  GHA -->|"vercel deploy"| PROD
  PROD -->|"rewrite"| SVC
  SVC --> PG
```

- The API image is built by Render from `api/Dockerfile` using the `render.yaml` Blueprint, only when `api/**` changes and CI passes.
- The site is built in Actions with the Vercel CLI, not by Vercel's git integration, so user data never passes through git.
- Each scheduled job has a repository variable that turns it on (`SYNC_ENABLED`, `BRIEFS_ENABLED`, `DEPLOY_ENABLED`, `REVIEWS_ENABLED`, `BACKUP_ENABLED`, `UPTIME_ENABLED`).

Full details: [LLD-pipelines.md](LLD-pipelines.md) and [docs/DEPLOY.md](../DEPLOY.md).

## 8. Quality attributes

| Attribute | How the design achieves it | Evidence |
|---|---|---|
| Performance for visitors | Static files on a CDN; lazy screen chunks; main chunk under 150 kB gzip; prefetch on hover | Bundle budget checked on build ([LLD-web.md](LLD-web.md)) |
| Cost | Free tiers only; cost grows with issues and tracked PRs, not visitors | No paid service in the repo |
| Availability | Visitors depend only on Vercel. A failed sync publishes nothing and the export refuses an empty catalogue, so the last good data stays live. A failed briefs run keeps only the tours that passed every check. | Daily uptime check ([LLD-pipelines.md](LLD-pipelines.md)) |
| Capacity of the API | One instance under 0.1 CPU and 512 MB | Load test: 266 MiB peak, 0 failures at 20 users ([loadtest/results](../../loadtest/results/)) |
| AI quality | Evals on real fixed issues, with a holdout run once, against a BM25 baseline | recall@1 0.63 vs 0.32 on holdout ([evals/results](../../evals/results/)) |
| AI safety | Schema parsing, citation checks, no-patch and no-copied-code checks; untrusted text delimited | Validator tests ([LLD-ai.md](LLD-ai.md)) |
| Privacy | No user token stored; opt-in profiles; delete reaches every device; encrypted backups | Privacy page and tests ([LLD-api.md](LLD-api.md)) |
| Accessibility | Keyboard path, list view for the globe, reduced motion, WCAG AA | axe: 0 violations ([ACCESSIBILITY.md](../ACCESSIBILITY.md)) |
| Operability | Request ids in JSON logs, runbook, job switches, restore drill | [RUNBOOK.md](../RUNBOOK.md) |

## 9. Security model

**Trust boundaries**

| Boundary | Untrusted input | Control |
|---|---|---|
| GitHub content into the AI pipeline | Issue bodies, comments, code from strangers | Delimited blocks with tag escaping; code read as data from tarballs and never run; unsafe paths skipped |
| LLM output into stored data | Model replies | Pydantic schema, citation checks, no-patch check; failures dropped |
| Stored data into the browser | Tours, reviews, catalogue | Zod parsing; plain text rendering; Shiki tokens as text nodes; no `dangerouslySetInnerHTML`; strict CSP with no inline script or style |
| Browser into the API | Requests from anyone | Session auth for `/api/me/**`, CSRF token on writes, Bucket4j rate limits per user, per IP and global, ProblemDetail errors, no CORS |
| Repo into Actions secrets | Workflow code | Data jobs never run on pull requests; each secret set only on the step that uses it; third-party actions pinned by SHA; gitleaks in CI |

**Identity.** GitHub OAuth with no scope. Sessions are stored in Postgres with Spring Session JDBC, for 30 days. Cookies are always `Secure` and `SameSite=Lax`, on the site's own origin.

**Startup checks.** In production the API refuses to start with a localhost or missing database, a plain-http public URL, or no OAuth App.

## 10. Failure modes

| Failure | Effect on users | Recovery |
|---|---|---|
| Render asleep | Signed-in actions wait about a minute; the app shows "waking up" | Automatic |
| Render down or out of hours | Signed-in features fail; browsing works | Fix on Render; uptime issue opens |
| Neon down | Same as above; sync fails and publishes nothing | Automatic when Neon returns |
| Sync fails or partial | Catalogue goes stale; one failing repo does not stop others | Next run; runbook |
| All LLM providers down | No new tours or explanations; keyword pages still built | Next run |
| A tour fails checks | Not shown; older tour stays | Retried once a day later |
| Deploy fails | Previous deployment stays live | Rerun Deploy |
| Database lost | Signed-in data lost | Restore from the encrypted backup ([RUNBOOK.md](../RUNBOOK.md)) |

## 11. Repository layout

| Path | Contents |
|---|---|
| `api/` | Spring Boot API and jobs, Flyway migrations, tests |
| `ai/` | Python package `firstmerge_ai`: curation, briefs, reviews, LLM client, evals, ops scripts |
| `web/` | React app, static sample data for local work |
| `data/` | Curated repo list, candidates, curation report, maintainer opt-out list |
| `evals/` | Eval datasets (dev and holdout) and result reports |
| `loadtest/` | k6 scripts, runner and results |
| `scripts/` | Backup and restore |
| `docs/` | This handbook, deploy guide, runbook, accessibility notes |
| `.github/workflows/` | CI, CodeQL and the scheduled jobs |
| `prototype/` | Static UI prototypes |
| `.claude/` | Agent rules, hooks and skills used to build the project |

## 12. Limits and future work

- **Catalogue size.** The catalogue is one file of about 2.1 MB (490 kB gzip) at 315 repos and about 8,400 issues. Splitting it into a repo list plus one issue file per repo is planned.
- **Freshness.** Data is at most about 4 hours old, and a review explanation can lag by the same.
- **Coverage.** Only curated repos, and tours only for issues the batch job has reached.
- **Single API instance.** Rate-limit counters are in memory, which is correct only with one instance.
- **Detection lag.** The uptime check runs daily, so an outage can go unnoticed for up to 24 hours.
- **Not built:** notifications, a command palette, tours on demand (removed on purpose).
