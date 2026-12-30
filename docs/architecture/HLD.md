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
12. [System design concepts in this document](#12-system-design-concepts-in-this-document)
13. [Limits and future work](#13-limits-and-future-work)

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
| Render free sleeps after 15 minutes and starts in one to two minutes (99 s measured locally at 0.1 CPU) | Anonymous visitors must never call the API. |
| Render free is 0.1 CPU and 512 MB | No heavy work in the web server. Sync, AI and exports run as jobs elsewhere. |
| Render free hours are shared with another project | No keep-alive pings. |
| Free LLM quotas are small and change without notice | AI runs in batch jobs with a provider fallback chain and a cap on work per run (`--max-new`, a time limit). The product must work when every provider is down. |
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
- **LLM providers** receive only public GitHub text: issues, code, and reviews on tracked PRs with the reviewer's login. No account data is ever sent.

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
| Web app | React 19, Vite 8, TypeScript, Tailwind v4 | The four journey screens (Pick, Understand, Build, Merge) plus Profile and Privacy. Reads static JSON. Calls the API only when the sign-in hint cookie is set. |
| Static hosting | Vercel Hobby | Serves the built app and data files from a CDN. Rewrites API paths to Render on the same origin. Sets the CSP and security headers. |
| API (web mode) | Java 21, Spring Boot 4.2, JdbcClient | GitHub sign-in, sessions, PR tracking, profiles, delete-my-data, a small public catalogue API. |
| API (job mode) | The same jar with `--firstmerge.job=...` | Sync from GitHub, health scores, claims, the static export, PR refresh. Runs in Actions, not on Render. |
| Database | Neon Postgres 17 | Repos, issues, PR history, health, users, sessions, tracked PRs, review explanations. |
| Briefs job | Python 3.12 | Builds code tours with one checked LLM call each, and keyword pages without an LLM. Writes JSON to the `data` branch. |
| Reviews job | Python 3.12 | Explains new reviews on tracked PRs and writes them to the database. |
| Deploy job | Vercel CLI in Actions | Assembles code, catalogue, profiles and briefs, then publishes the site. |
| Backup and Uptime jobs | Bash, Python | Encrypted nightly database dump; a daily check that opens and closes a GitHub issue. |

## 4. The core idea: two paths

The design splits user traffic into two paths, a read path and a write path. A third path, batch work, never serves a request.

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
- **Write path.** Only per-user actions (sign-in, tracking a PR, the Merge screen, profile switch, deletion) reach the API. The browser calls `/api/me` only when the `fm_signed_in` hint cookie says a session may exist.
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
  Dep->>Dep: code from main, catalogue from newest successful Sync artifact on main, briefs from data
  Dep->>V: vercel deploy --prebuilt --prod
  Dep->>V: delete older production deployments
  Dep->>V: check the live site (when SITE_URL is set)
```

Notes on the chain:

- The track step runs even if the sync step failed, and its own failure does not stop the export. The export runs only if the sync step succeeded, so a failed sync publishes nothing.
- Briefs and Reviews start only when the Sync workflow succeeded. Deploy starts when Briefs completes with any result except cancelled, so a Briefs run that failed half-way still publishes what it saved.
- Deploy also runs on every push to `main` that changes `web/**` or `deploy.yml`, and can be started by hand.

### 5.2 A visitor opens a tour

```mermaid
sequenceDiagram
  participant B as Browser
  participant CDN as Vercel CDN
  B->>CDN: GET / (app shell, main chunk)
  B->>CDN: GET /data/catalog.json
  B->>CDN: GET /data/briefs/ready.json
  Note over B: Pick: rank repos, choose best issue
  B->>CDN: hover or focus a link: prefetch chunk and tour file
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
  B->>A: callback with code (via the /login/oauth2 rewrite)
  A->>GH: exchange code, read public profile
  A->>DB: upsert app_user, create session
  A-->>B: session cookie, fm_signed_in hint
  B->>A: POST /api/me/prs (X-XSRF-TOKEN header)
  A->>A: rate limit (10 adds per user per hour)
  A->>A: check link shape, repo is listed, fewer than 10 tracked
  A->>GH: read PR with app token
  A->>A: check the PR author is this user
  A->>DB: save tracked_pr
  A-->>B: 201 with the tracked PR
  Note over B: The app opens /merge
```

The checks before the GitHub read are cheap and need no quota, so a bad request never spends the shared GitHub token. Re-adding a PR the user already tracks skips the limit of 10. The user's OAuth token is used once to read the profile and is never stored. All PR reads use the app's own token, because the data is public.

## 6. Data stores

| Store | What it holds | Written by | Read by |
|---|---|---|---|
| Neon Postgres | Repos, issues, PR history, prior contributors, health, sync runs, users, sessions, tracked PRs, review explanations | Sync job, API, Reviews job | API, Sync job, Reviews job, Backup job |
| `data` branch | `briefs/index.json`, `ready.json`, one JSON per tour, keyword pages | Briefs job (a ruleset blocks deletion and force-push; it does not stop other pushes) | Briefs job, Deploy job |
| Actions artifacts | `catalog` artifact: `catalog.json` and `profiles/` (2 days); `backup` artifact: encrypted dump without session rows (14 days) | Sync job, Backup job | Briefs job, Deploy job, a human restoring |
| Vercel deployment | The built site plus all static data | Deploy job | Visitors |
| Browser storage | `localStorage`: chosen stacks, checklist ticks, merges that already got confetti. `sessionStorage`: the sign-in return path | Web app | Web app |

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
| Performance for visitors | Static files on a CDN; lazy screen chunks; main chunk under 150 kB gzip; prefetch on hover or focus | Budget is a rule in `web/CLAUDE.md`, checked by reading the build output; no automated gate ([LLD-web.md](LLD-web.md)) |
| Cost | Free tiers only; cost grows with issues and tracked PRs, not visitors | No paid service in the repo |
| Availability | Visitors depend only on Vercel. A failed sync publishes nothing, and both the export and the deploy refuse an empty catalogue, so the last good data stays live. A failed briefs run keeps only the tours that passed every check. | Daily uptime check ([LLD-pipelines.md](LLD-pipelines.md)) |
| Capacity of the API | One instance under 0.1 CPU and 512 MB | Load test: 266 MiB peak, 0 failures at 20 users ([loadtest/results](../../loadtest/results/)) |
| AI quality | Evals on real fixed issues, with a holdout run once, against a BM25 baseline | recall@1 0.63 vs 0.32 on holdout ([evals/results](../../evals/results/)) |
| AI safety | Schema parsing, citation checks, no-patch and no-copied-code checks; untrusted text delimited | Validator tests ([LLD-ai.md](LLD-ai.md)) |
| Privacy | No user token stored; opt-in profiles; delete reaches every device; encrypted backups | Privacy page and tests ([LLD-api.md](LLD-api.md)) |
| Accessibility | Keyboard path, list view for the globe, reduced motion, WCAG AA | axe: 0 violations in a manual pass, not in CI ([ACCESSIBILITY.md](../ACCESSIBILITY.md)) |
| Operability | Request ids in JSON logs, runbook, job switches, restore drill | [RUNBOOK.md](../RUNBOOK.md) |

## 9. Security model

**Trust boundaries**

| Boundary | Untrusted input | Control |
|---|---|---|
| GitHub content into the AI pipeline | Issue bodies, comments, code from strangers | Delimited blocks with tag escaping; code read as data from tarballs and never run; unsafe paths skipped |
| LLM output into stored data | Model replies | Pydantic schema, citation checks, no-patch check; failures dropped |
| Stored data into the browser | Tours, reviews, catalogue | Zod parsing; plain text rendering; Shiki tokens as text nodes; no `dangerouslySetInnerHTML`; strict CSP with no inline script or style |
| Browser into the API | Requests from anyone | Session auth for `/api/me` and `/api/me/**`, CSRF token on writes, Bucket4j rate limits per user, per IP and global, ProblemDetail errors, no CORS |
| Repo into Actions secrets | Workflow code | Data jobs never run on pull requests; each secret set only on the step that uses it; third-party actions pinned by SHA; gitleaks in CI |

**Identity.** GitHub OAuth with no scope. Sessions are stored in Postgres with Spring Session JDBC. A row expires after 30 days without use, but the `fm_signed_in` hint cookie is set once, at sign-in, so the site asks a user to sign in again after 30 days even if active. Three cookies, all on the site's own origin:

| Cookie | Readable by the page | Purpose |
|---|---|---|
| `fm_session` | No (`HttpOnly`) | The session id. Always `Secure`, `SameSite=Lax`, 30-day `Max-Age`. |
| `fm_signed_in` | Yes | Holds `1` and no secret. Tells the app a session may exist, so it is worth calling `/api/me`. Always `Secure`, `SameSite=Lax`. |
| `XSRF-TOKEN` | Yes | Spring's CSRF token. The app sends it back as the `X-XSRF-TOKEN` header on every POST, PUT and DELETE. |

**Startup checks.** With the `prod` profile the API refuses to start with a localhost or missing database, a localhost or plain-http public URL, or no OAuth App.

## 10. Failure modes

| Failure | Effect on users | Recovery |
|---|---|---|
| Render asleep | Signed-in actions wait one to two minutes; the app shows "waking up" | Automatic |
| Render down or out of hours | Signed-in features fail; browsing works | Fix on Render; the uptime issue opens if `API_URL` is set |
| Neon down | Same as above; sync fails and publishes nothing | Automatic when Neon returns |
| Sync fails | Nothing is published; the catalogue goes stale | Next run; runbook |
| Sync partial (some repos failed, or the GraphQL budget ran low) | The run still counts as a success and publishes; failed repos keep their old data | Next run continues |
| All LLM providers down | No new tours or explanations; keyword pages still built | Next run |
| A tour fails checks | Not shown; a good older tour stays | Retried once, a day later. After that, only a new prompt version tries it again |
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

## 12. System design concepts in this document

A learning aid. Each concept links to its explanation in [LEARNING.md](../LEARNING.md), from the basics to the advanced level.

| Concept | Where it shows up | Why it matters |
|---|---|---|
| [Static content and CDNs](../LEARNING.md#c2-static-content-and-cdns) | Sections 3, 4 and 5.2: every anonymous read is a file on the Vercel CDN | A CDN serves any number of readers at no cost to the origin. |
| [Cookies and sessions](../LEARNING.md#c6-cookies-and-sessions) | Section 9: `fm_session`, the `fm_signed_in` hint and `XSRF-TOKEN`; sessions in Postgres | Sessions in the database survive a server that sleeps or restarts. |
| [Separating the read path from the write path](../LEARNING.md#c9-separating-the-read-path-from-the-write-path) | Section 4: read path, write path and batch path | Each path can be sized, priced and secured for its own load. |
| [Precomputation and materialized views](../LEARNING.md#c10-precomputation-and-materialized-views) | Sections 4 and 5.1: catalogue, tours, keyword pages and profiles built ahead of time | Work done once in a job is never done per request. |
| [Batch jobs and scheduling](../LEARNING.md#c11-batch-jobs-and-scheduling) | Sections 3 and 5.1: Sync every 4 hours, nightly Backup, daily Uptime | Slow and quota-bound work runs off the request path. |
| [Rate limiting with token buckets](../LEARNING.md#c14-rate-limiting-with-token-buckets) | Sections 5.3 and 9: Bucket4j limits per user, per IP and global | Limits protect a shared GitHub token and a small server from one client. |
| [Validating data at trust boundaries](../LEARNING.md#c16-validating-data-at-trust-boundaries) | Section 9: Pydantic on LLM output, Zod in the browser | Data from strangers and models is checked before anyone relies on it. |
| [Atomic writes](../LEARNING.md#c18-atomic-writes) | Section 5.1: the export writes a temp file and moves it into place; briefs save one by one | A reader or a failed run never sees half a file. |
| [Web security: XSS, CSRF and CSP](../LEARNING.md#c19-web-security-xss-csrf-and-csp) | Section 9: text-node rendering, CSRF token on writes, strict CSP | Three layers stop injected script and forged requests. |
| [Deleting data: cascades and retention](../LEARNING.md#c20-deleting-data-cascades-and-retention) | Sections 6 and 9: delete my data, 2-day artifacts, 14-day backups | Every copy of user data has a known end date. |
| [Health checks: liveness and readiness](../LEARNING.md#c21-health-checks-liveness-and-readiness) | Section 7: Render checks `/livez`; the uptime job also checks readiness | Liveness restarts a stuck process; readiness says it can serve. |
| [Designing for cost and free-tier limits](../LEARNING.md#c23-designing-for-cost-and-free-tier-limits) | Section 1: every constraint row | Zero cost is a requirement that shapes the whole architecture. |
| [Cold starts and scale to zero](../LEARNING.md#c24-cold-starts-and-scale-to-zero) | Sections 1, 4 and 10: Render sleeps after 15 minutes; the hint cookie keeps visitors away | A free server that sleeps must never sit on a visitor's path. |
| [Graceful degradation and fallbacks](../LEARNING.md#c25-graceful-degradation-and-fallbacks) | Section 10: keyword pages, the last good catalogue, "waking up" states | Each failure removes one feature, not the product. |
| [Eventual consistency and freshness](../LEARNING.md#c27-eventual-consistency-and-freshness) | Sections 5.1 and 13: data usually up to about 5 hours old; profiles change at the deploy after the next sync | Accepting stale data is what makes the read path free. |
| [Pipelines as a chain of jobs](../LEARNING.md#c28-pipelines-as-a-chain-of-jobs) | Section 5.1: Sync, then Briefs and Reviews, then Deploy, linked by `workflow_run` | Each job can fail, retry and be switched off on its own. |
| [Immutable builds and deploys](../LEARNING.md#c29-immutable-builds-and-deploys) | Section 7: `vercel build` then `deploy --prebuilt`; older deployments removed | What was built is exactly what goes live, and rollback is a redeploy. |
| [Defense in depth](../LEARNING.md#c30-defense-in-depth) | Section 9: trust-boundary table, startup checks, secrets per step | No single missed check exposes users or secrets. |
| [Quotas, budgets and provider chains](../LEARNING.md#c35-quotas-budgets-and-provider-chains) | Sections 1, 3 and 13: Groq, Gemini, GitHub Models; work capped per run | Free LLM quotas fail often, so the job moves to the next provider. |
| [Capacity planning and load testing](../LEARNING.md#c36-capacity-planning-and-load-testing) | Section 8: the API image tested at 0.1 CPU and 512 MB | Numbers from production's limits decide what may touch the API. |
| [Backups, restore, RPO and RTO](../LEARNING.md#c37-backups-restore-rpo-and-rto) | Sections 6 and 10: nightly encrypted dump, restore runbook | A nightly backup bounds data loss to about one day. |
| [Privacy by design](../LEARNING.md#c38-privacy-by-design) | Sections 2, 6 and 9: no stored OAuth token, profiles never in git, opt-in pages | Data that is never collected cannot leak. |
| [Scaling past one instance](../LEARNING.md#c39-scaling-past-one-instance) | Section 13: in-memory rate limits assume one API instance | Knowing what breaks at two instances is part of the design. |

## 13. Limits and future work

- **Catalogue size.** The catalogue is one file that every visitor downloads whole. Measured on the live site on 2026-12-29: 315 repos and 8,462 issues in 2.2 MB, about 510 kB gzip. (The committed 60-repo sample used for local work is 345 kB.) Splitting it into a repo list plus one issue file per repo is planned.
- **Freshness.** A sync is scheduled every 4 hours, and its data goes live after Briefs and Deploy finish. The site is usually up to about 5 hours behind, and longer if GitHub starts a run late or a run fails. A review explanation lags in a similar way.
- **Coverage.** Only curated repos, and tours only for issues the batch job has reached.
- **Single API instance.** Rate-limit counters are in memory, which is correct only with one instance.
- **LLM budget per run, not per day.** The client keeps a daily call budget in a file under `FIRSTMERGE_CACHE`. In Actions that folder is the runner's temp folder, so it starts empty each run. The real limits are `--max-new`, the time limit and the providers' own quotas.
- **Detection lag.** The uptime check runs daily, so an outage can go unnoticed for up to 24 hours.
- **Not built:** notifications, a command palette, tours on demand (removed on purpose).
