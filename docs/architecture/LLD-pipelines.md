# LLD: Pipelines, deployment and operations

All scheduled and batch work in FirstMerge runs in GitHub Actions. Eight workflows in `.github/workflows/` do it. Sync pulls GitHub data into Neon and exports a static catalogue. Briefs builds code tours and commits them to the `data` branch. Deploy builds the site with that data and publishes it to Vercel. Reviews explains review comments. Backup dumps the database. Uptime checks the live service. CI and CodeQL guard every pull request. The API runs as one Docker container on Render free, the database is Neon free, and the site is static files on Vercel Hobby. Visitors read only static files, so nothing a visitor does wakes a server. This document explains each pipeline step by step, the deployment setup of each service, and how to operate and change them. Setup steps live in [`../DEPLOY.md`](../DEPLOY.md) and incident steps in [`../RUNBOOK.md`](../RUNBOOK.md); this file links to them and does not repeat them.

Related: [`HLD.md`](HLD.md) (system view), [`LLD-api.md`](LLD-api.md) (job mode, export, health endpoints), [`LLD-ai.md`](LLD-ai.md) (brief and review batch internals), [`LLD-web.md`](LLD-web.md) (how the site reads the static data), [`DESIGN-DECISIONS.md`](DESIGN-DECISIONS.md), [`../../DECISIONS.md`](../../DECISIONS.md).

## Contents

1. [Overview: the job chain](#1-overview-the-job-chain)
2. [Scheduled and data workflows](#2-scheduled-and-data-workflows)
3. [CI and CodeQL](#3-ci-and-codeql)
4. [Deploy in depth](#4-deploy-in-depth)
5. [The data branch](#5-the-data-branch)
6. [Render (API)](#6-render-api)
7. [Vercel (site)](#7-vercel-site)
8. [Neon (database)](#8-neon-database)
9. [Backups and restore](#9-backups-and-restore)
10. [Uptime checks and alerting](#10-uptime-checks-and-alerting)
11. [Load testing](#11-load-testing)
12. [Secrets and variables inventory](#12-secrets-and-variables-inventory)
13. [Security in the pipeline](#13-security-in-the-pipeline)
14. [Operating it](#14-operating-it)
15. [Free-tier limits and cost model](#15-free-tier-limits-and-cost-model)
16. [System design concepts in this document](#16-system-design-concepts-in-this-document)

---

## 1. Overview: the job chain

```mermaid
flowchart LR
  cron4h(["cron 17 */4 * * *"]) --> Sync
  cronB(["cron 41 3 * * *"]) --> Backup
  cronU(["cron 23 6 * * *"]) --> Uptime
  Sync -- "uploads" --> Art[("catalog artifact, 2 days")]
  Sync -- "workflow_run success" --> Briefs
  Sync -- "workflow_run success" --> Reviews
  Art -- "download" --> Briefs
  Briefs -- "git push" --> DataBr[("data branch")]
  Briefs -- "workflow_run completed" --> Deploy
  Art -- "newest Sync run on main" --> Deploy
  DataBr -- "clone" --> Deploy
  Deploy -- "vercel deploy --prebuilt --prod" --> Vercel["Vercel: site + static JSON"]
  Sync --> Neon[("Neon Postgres")]
  Reviews --> Neon
  Backup -- "pg_dump" --> Neon
  Backup -- "uploads" --> BArt[("backup artifact, 14 days")]
  Uptime -- "GET" --> Vercel
  Uptime -- "GET /livez, readiness (if API_URL set)" --> Render["Render: Spring Boot API"]
  Render --> Neon
  Push(["push to main"]) --> CI
  Push --> CodeQL
  Push -- "web/** or deploy.yml" --> Deploy
  CI -- "checks pass, api/**" --> Render
```

How to read it:

- **Sync is the root.** It runs every 4 hours. On success it fires Briefs and Reviews through `workflow_run`.
- **Briefs feeds Deploy.** Deploy runs after every Briefs run that was not cancelled, also when Briefs failed or was skipped (see [4.1](#41-triggers-and-guards)).
- **Deploy takes data from two places:** the newest successful Sync artifact on `main`, and the `data` branch.
- **Backup and Uptime** run on their own daily schedules and do not depend on the chain.
- **A push to `main`** runs CI and CodeQL. It also runs Deploy when it touches `web/**` or `deploy.yml`. Render rebuilds the API for `api/**` changes once CI passes (`render.yaml`, `autoDeployTrigger: checksPass`).

### Workflow summary

| Workflow | File | Trigger | Gate variable | Timeout | Writes to |
|---|---|---|---|---|---|
| CI | `ci.yml` | push and PR to `main` | none | 5–20 min per job | nothing |
| CodeQL | `codeql.yml` | push and PR to `main`, cron `17 3 * * 1` | none | 30 min | code scanning alerts |
| Sync | `sync.yml` | cron `17 */4 * * *`, manual | `SYNC_ENABLED` | 300 min | Neon, `catalog` artifact |
| Briefs | `briefs.yml` | after Sync on `main` succeeds, manual | `BRIEFS_ENABLED` | 60 min | `data` branch |
| Review explanations | `reviews.yml` | after Sync on `main` succeeds, manual | `REVIEWS_ENABLED` | 30 min | Neon |
| Deploy | `deploy.yml` | after Briefs completes, push to `main` (`web/**`, `deploy.yml`), manual | `DEPLOY_ENABLED` | 20 min | Vercel production |
| Backup | `backup.yml` | cron `41 3 * * *`, manual | `BACKUP_ENABLED` | 20 min | `backup` artifact |
| Uptime | `uptime.yml` | cron `23 6 * * *`, manual | `UPTIME_ENABLED` | 10 min | GitHub issue labelled `uptime` |

All cron times are UTC. Sync's schedule means 00:17, 04:17, 08:17, 12:17, 16:17 and 20:17 UTC.

This is the requested schedule. GitHub starts scheduled runs late and drops some: from 24 to 29 December 2026 Sync started 2–4 times a day, often hours off these times. Figures in this document based on six runs a day are upper bounds.

### The gate pattern

Every data and operations workflow has one job with an `if:` on a repository variable, for example `if: ${{ vars.SYNC_ENABLED == 'true' }}`. Any other value, or no variable, skips the job. The run still appears in the Actions tab, with a skipped job. This lets the code merge before the accounts exist, and lets the owner turn each job on in order ([`../DEPLOY.md`](../DEPLOY.md), "Turning it on": Sync, Briefs, Deploy, then Reviews, Backup, Uptime).

---

## 2. Scheduled and data workflows

### 2.1 Sync (`.github/workflows/sync.yml`)

Syncs the curated repos, issues, claims, PR history and health scores into Neon, refreshes tracked PRs, and exports the static catalogue. It runs the API jar in job mode, so syncing never uses Render hours (DECISIONS D13).

| Item | Value |
|---|---|
| Triggers | `schedule: "17 */4 * * *"`, `workflow_dispatch` |
| Gate | `vars.SYNC_ENABLED == 'true'` |
| Permissions | `contents: read` |
| Concurrency | group `sync`, `cancel-in-progress: false` (a new run waits; it never kills a running sync) |
| Runner, timeout | `ubuntu-latest`, 300 minutes |
| Artifact | `catalog` (the whole `$RUNNER_TEMP/export/` folder), `retention-days: 2` |
| Typical duration | First run 1 h 48 min (2026-12-28); later runs 31–38 min. PLAN §8's estimate of 10–20 min is out of date |

Steps, in order:

| # | Step | What it does | Secrets and env |
|---|---|---|---|
| 1 | `actions/checkout@v7` | Checks out the commit that triggered the run | none |
| 2 | `actions/setup-java@v6` | Temurin 21 with the Maven cache | none |
| 3 | Build API jar | `./mvnw -B -q package -DskipTests` in `api/` | none |
| 4 | Run sync job | `java -jar target/firstmerge-api-*.jar --firstmerge.job=sync --spring.main.web-application-type=none` | `GITHUB_TOKEN` from `FIRSTMERGE_GH_TOKEN`; `SPRING_DATASOURCE_URL/USERNAME/PASSWORD` from `NEON_JDBC_URL`, `NEON_USERNAME`, `NEON_PASSWORD`; `FIRSTMERGE_REPOS_FILE` and `FIRSTMERGE_OPT_OUT_FILE` set to `${{ github.workspace }}/data/repos.json` and `.../data/opt-out.txt`; `JAVA_TOOL_OPTIONS=-Xmx512m` |
| 5 | Refresh tracked pull requests | Same jar, `--firstmerge.job=track` (D23) | Same token and Neon secrets |
| 6 | Export static catalogue | Same jar, `--firstmerge.job=export`; writes `catalog.json` and `profiles/` to `$RUNNER_TEMP/export` | Neon secrets only; `FIRSTMERGE_EXPORT_DIR` |
| 7 | Keep catalogue as artifact | `actions/upload-artifact@v7`, name `catalog`, retention 2 days | none |

Failure behaviour:

- **Step 5** has `if: ${{ !cancelled() }}` and `continue-on-error: true`. It runs even if the sync failed part way, and its failure never blocks the export.
- **Step 6** has no condition, so it is skipped when step 4 failed. A failed sync therefore produces no new artifact, and the job fails. Briefs and Reviews do no work, because their jobs need `conclusion == 'success'`. Their runs still appear as skipped, and the skipped Briefs run still triggers Deploy, which republishes the newest successful Sync artifact. If that artifact is older than 2 days it has expired, and Deploy fails.
- **The export refuses an empty catalogue** (D29). An empty export means a broken database or sync, and publishing it would blank the site.
- **Why 2 days of retention:** the artifact holds public profiles, which are user data. Two days means a deleted profile leaves all artifacts within 2 days (D31, privacy page).

The GitHub token is a fine-grained personal access token with public repositories read-only (comment in `sync.yml`; [`../DEPLOY.md`](../DEPLOY.md) step 2). The workflow comment states the budget as 5,000 GraphQL points per hour.

### 2.2 Briefs (`.github/workflows/briefs.yml`)

Builds code tours (briefs) and keyword pages for free beginner issues and commits them to the `data` branch (D19, D21). Briefs are static JSON, so reading one never wakes a server.

| Item | Value |
|---|---|
| Triggers | `workflow_run` of `Sync`, `types: [completed]`, `branches: [main]`; `workflow_dispatch` with inputs `max_new` (default `"15"`) and `dry_run` (boolean, default `false`) |
| Gate | `vars.BRIEFS_ENABLED == 'true'` and (manual run or `workflow_run.conclusion == 'success'`) |
| Permissions | `contents: write` (push to `data`; `main` stays protected), `actions: read` (download the Sync artifact) |
| Concurrency | group `briefs`, `cancel-in-progress: false` |
| Runner, timeout | `ubuntu-latest`, 60 minutes; the batch itself stops at `--max-minutes 45` |
| Artifact | none; output goes to the `data` branch |

Steps, in order:

1. **Checkout `main`** with `persist-credentials: false`. The job always runs the code on `main`, never the branch of the trigger.
2. **`astral-sh/setup-uv`** (pinned by SHA), then `uv sync --locked` in `ai/`.
3. **Get the catalogue.**
   - On `workflow_run`: `actions/download-artifact@v8` downloads artifact `catalog` from the triggering run id, with `github.token`.
   - On manual dispatch: copies the committed `web/public/data/catalog.json`, a 60-repo sample. Against a filled `data` branch this makes most stored pages look gone (see [section 14](#14-operating-it)).
4. **Check out the brief store.** `git ls-remote --exit-code --heads <repo> data`:
   - exit 0: shallow clone of `data` into `$RUNNER_TEMP/store`;
   - exit 2 (no branch yet): `git init -b data`, an empty store;
   - any other code: the job stops. A network error never starts an empty store.
5. **Build briefs.** `uv run python -m firstmerge_ai.brief.batch --catalog ... --store $RUNNER_TEMP/store/briefs --max-new $MAX_NEW --max-minutes 45 [--dry-run]`. Env: `GITHUB_TOKEN` (the workflow's `github.token`), `GROQ_API_KEY`, `GEMINI_API_KEY`, `GITHUB_MODELS_TOKEN`, `FIRSTMERGE_CACHE`, `MAX_NEW` (default 15), `DRY_RUN`.
6. **Commit briefs to the data branch.** Condition `!cancelled() && !inputs.dry_run`. It runs `git add -A`; if nothing changed it prints "No brief changed." and exits. Otherwise it commits as `github-actions[bot]` with message `data: briefs from run <run id>` and runs a plain `git push ... HEAD:data` with `github.token`.

Failure behaviour:

- **A run that fails half-way still pushes what it finished.** The store writes each brief and the index atomically, one by one, so the store is always consistent (comment in `briefs.yml`). A run stopped by a broken catalogue changed nothing, so there is nothing to push.
- **Provider outages** are handled inside the batch: an outage records nothing, and two outages in a row stop the run early (D19).
- **Budget:** at most 15 new briefs per run and 3 per repo per run. At 6 syncs a day that is about 90 briefs a day, close to Groq's free 100 requests a day (D19). Keyword pages run after the LLM work, with the time left, for at most 20 repos per run, and still run when every provider is down (D21).
- **Dry run** (`dry_run: true`): plans only, no LLM calls, and the commit step is skipped.

Pipeline internals (selection order, validation, the no-patch check): [`LLD-ai.md`](LLD-ai.md).

### 2.3 Review explanations (`.github/workflows/reviews.yml`)

Explains new review comments on tracked PRs in plain words and stores them in Neon for the Merge screen (D24). It runs after Sync because Sync's `track` step refreshes tracked PRs and their reviews.

| Item | Value |
|---|---|
| Triggers | `workflow_run` of `Sync`, `completed`, `branches: [main]`; `workflow_dispatch` with `max_new` (default `"20"`) and `dry_run` |
| Gate | `vars.REVIEWS_ENABLED == 'true'` and (manual run or Sync succeeded) |
| Permissions | `contents: read` |
| Concurrency | group `reviews`, `cancel-in-progress: false` |
| Runner, timeout | `ubuntu-latest`, 30 minutes; the batch stops at `--max-minutes 20` |
| Artifact | none |

Steps: checkout `main` (`persist-credentials: false`), setup-uv, `uv sync --locked`, then `uv run python -m firstmerge_ai.review.batch --max-new $MAX_NEW --max-minutes 20 [--dry-run]`. That last step gets `NEON_JDBC_URL`, `NEON_USERNAME`, `NEON_PASSWORD`, `GROQ_API_KEY`, `GEMINI_API_KEY`, `GITHUB_MODELS_TOKEN`, `FIRSTMERGE_CACHE`, `MAX_NEW` (default 20) and `DRY_RUN`.

Reviews does not feed Deploy: its output lives in Neon, and the API serves it to signed-in users.

### 2.4 Deploy (`.github/workflows/deploy.yml`)

Builds the site from `main` plus the newest data and publishes it to Vercel production. Full detail in [section 4](#4-deploy-in-depth).

| Item | Value |
|---|---|
| Triggers | `workflow_run` of `Briefs`, `completed` (no branch filter); `push` to `main` with `paths: ["web/**", ".github/workflows/deploy.yml"]`; `workflow_dispatch` |
| Gate | `vars.DEPLOY_ENABLED == 'true'` and (not a `workflow_run`, or its conclusion is not `cancelled`) |
| Permissions | `contents: read`, `actions: read` |
| Concurrency | group `deploy`, `cancel-in-progress: true` ("only the newest data matters") |
| Runner, timeout | `ubuntu-latest`, 20 minutes; `shell: bash` so steps run with `-eo pipefail` |
| Typical duration | 2–3 minutes per deploy, about six a day (D31) |

### 2.5 Backup (`.github/workflows/backup.yml`)

Nightly encrypted `pg_dump` of Neon, kept 14 days (D29). Detail in [section 9](#9-backups-and-restore).

| Item | Value |
|---|---|
| Triggers | `schedule: "41 3 * * *"`, `workflow_dispatch` |
| Gate | `vars.BACKUP_ENABLED == 'true'` |
| Permissions | `contents: read` |
| Concurrency | group `backup`, `cancel-in-progress: false` |
| Runner, timeout | `ubuntu-latest`, 20 minutes |
| Artifact | `backup`, path `firstmerge-*.dump.gpg`, `retention-days: 14`, `if-no-files-found: error` |

Steps: checkout (`persist-credentials: false`); "Dump and encrypt" runs `scripts/backup.sh "$RUNNER_TEMP/firstmerge-$(date -u +%Y-%m-%d).dump.gpg"` with `DATABASE_URL` from `NEON_JDBC_URL`, `PGUSER` from `NEON_USERNAME`, `PGPASSWORD` from `NEON_PASSWORD`, `BACKUP_PASSPHRASE`, and `PG_VERSION` from the variable of that name (default `17`); then upload the artifact. If the script fails or writes no file, the job fails.

### 2.6 Uptime (`.github/workflows/uptime.yml`)

Daily check of the site, its data and the API (D29). Detail in [section 10](#10-uptime-checks-and-alerting).

| Item | Value |
|---|---|
| Triggers | `schedule: "23 6 * * *"`, `workflow_dispatch` |
| Gate | `vars.UPTIME_ENABLED == 'true'` |
| Permissions | `contents: read`, `issues: write` |
| Concurrency | group `uptime`, `cancel-in-progress: false` |
| Runner, timeout | `ubuntu-latest`, 10 minutes |
| Env | job level `GH_TOKEN` (`github.token`), `GH_REPO`; check step `SITE_URL`, `API_URL` (variables) |

Steps: checkout, setup-uv, `uv sync --locked`, run the checks (`continue-on-error: true`), then either open or update the issue (on failure, and the job ends with `exit 1`) or close open `uptime` issues (on success).

---

## 3. CI and CodeQL

### 3.1 CI (`.github/workflows/ci.yml`)

Runs on every push to `main` and every pull request to `main`. Permissions are `contents: read`. Concurrency group `ci-<workflow>-<ref>` with `cancel-in-progress: true`, so a new push to a PR cancels the older run. No secrets are used.

| Job | Name in the checks list | Timeout | What it runs |
|---|---|---|---|
| `api` | API (build, tests) | 20 min | Temurin 21 with the Maven cache; `./mvnw -B verify` in `api/`. Testcontainers uses the runner's Docker for a real Postgres. |
| `ai` | AI (lint, tests) | 10 min | setup-uv (SHA-pinned); `uv sync --locked`; `uv run ruff check .`; `uv run ruff format --check .`; `uv run pytest -q` in `ai/` |
| `web` | Web (types, lint, build) | 10 min | Node 22 with the npm cache; `npm ci`; `npm run lint`; `npm test`; `npm run build` in `web/` |
| `secrets` | Secret scan (gitleaks) | 5 min | Full history checkout (`fetch-depth: 0`); `docker run ghcr.io/gitleaks/gitleaks:v8.24.3 git /repo --config /repo/.gitleaks.toml --redact --no-banner --exit-code 1` |
| `hooks` | Agent hooks (guard tests) | 5 min | Full history checkout; `python3 .claude/hooks/test_guard.py` |

The `hooks` job needs full history because `guard.py` checks whether a migration already exists on `origin/main` (see [13.4](#134-claude-agent-hooks)).

Render's `autoDeployTrigger: checksPass` waits for the commit's GitHub checks on `main` to pass before it rebuilds the API. The `render.yaml` comment says "only after CI passed on main"; the repo does not say whether Render also waits for CodeQL.

The same checks run locally through the `verify` skill (root `CLAUDE.md`).

### 3.2 CodeQL (`.github/workflows/codeql.yml`)

| Item | Value |
|---|---|
| Triggers | push and PR to `main`; `schedule: "17 3 * * 1"` (Mondays 03:17 UTC) |
| Permissions | `contents: read`, `security-events: write` |
| Matrix | `java-kotlin`, `python`, `javascript-typescript`, all with `build-mode: none`; `fail-fast: false` |
| Timeout | 30 min |
| Steps | checkout, `github/codeql-action/init@v4`, `github/codeql-action/analyze@v4` |

`build-mode: none` means CodeQL analyses source without building the Maven project.

### 3.3 Action pinning policy

Root `CLAUDE.md`: "first-party GitHub actions by major tag, third-party actions by commit SHA with the version in a comment."

| Action or tool | Pin | Where |
|---|---|---|
| `actions/checkout@v7`, `actions/setup-java@v6`, `actions/setup-node@v7` / `@v6`, `actions/upload-artifact@v7`, `actions/download-artifact@v8`, `github/codeql-action/*@v4` | major tag (first-party) | all workflows |
| `astral-sh/setup-uv@36300bab3f61b84e19f32b6bd26b7897f3c7e951 # v10.4.2` | commit SHA (third-party) | ci, briefs, reviews, deploy, uptime |
| gitleaks | Docker image tag `v8.24.3` | ci |
| Vercel CLI | npm version `vercel@69.10.0` (job env `VERCEL`) | deploy |

Dependabot (`.github/dependabot.yml`) opens weekly update PRs for Maven (`/api`), uv (`/ai`), npm (`/web`, minor and patch grouped) and GitHub Actions (`/`).

---

## 4. Deploy in depth

### 4.1 Triggers and guards

- **After Briefs** (`workflow_run`, `completed`). The job's `if` skips only a cancelled Briefs run. So Deploy also runs when Briefs failed or was skipped (for example `BRIEFS_ENABLED` off). The catalogue still updates in that case, and the briefs are whatever the `data` branch holds.
- **On a push to `main`** that touches `web/**` or `deploy.yml`. A code change to the site goes live without waiting for the next Sync.
- **By hand** (Actions → Deploy → Run workflow).
- **Concurrency** `deploy` with `cancel-in-progress: true`. A newer run cancels an older one, since only the newest data matters.
- **Always `main`.** Checkout uses `ref: main`, and the catalogue comes only from a Sync run on `main`.

### 4.2 Why the site is built in Actions (D31)

The original plan (PLAN §8) was Vercel's git integration with a deploy hook, which would build from a `data` branch holding all data. D31 changed that:

- **Profiles are user data.** Committed to a public branch, a profile would stay in git history after "delete my data". An artifact expires; a commit does not.
- **The data is already in Actions.** The catalogue and profiles sit in the Sync artifact. A build in Actions takes them from there, with no extra branch to keep.
- **A git-triggered Vercel build would be wrong.** It would have only the committed sample data and an unfilled `__API_ORIGIN__`. That is why [`../DEPLOY.md`](../DEPLOY.md) step 5 says to disconnect Git in the Vercel project.

Alternatives considered (D31): the deploy hook (simpler, but user data in git history); Netlify or Cloudflare Pages (about the same, but Vercel's rewrite proxy keeps one origin).

### 4.3 Steps

```mermaid
sequenceDiagram
  autonumber
  participant GA as "Deploy job"
  participant GH as "GitHub API"
  participant DB as "data branch"
  participant VC as "Vercel CLI"
  participant VA as "Vercel API"
  participant Site as "Live site"
  GA->>GA: checkout main, setup-node 22
  GA->>GH: gh run list sync.yml, branch main, status success, limit 1
  GH-->>GA: newest run id
  GA->>GH: gh run download run id, artifact catalog
  GA->>GA: check repos count is at least 1, copy catalog.json and profiles
  GA->>DB: git ls-remote, then shallow clone
  DB-->>GA: briefs folder
  GA->>GA: replace web/public/data/briefs
  GA->>GA: validate API_ORIGIN, sed __API_ORIGIN__ in vercel.json
  GA->>GA: npm ci (no secrets)
  GA->>VC: vercel pull --environment=production (token)
  GA->>VC: vercel build --prod (no token)
  GA->>VC: vercel deploy --prebuilt --prod (token)
  VC-->>GA: deployment URL
  GA->>VA: GET v6/deployments, target production
  VA-->>GA: list
  GA->>GA: check new URL is in the list
  GA->>VA: DELETE v13/deployments/id for each older one
  GA->>Site: uptime.py --site SITE_URL (if SITE_URL set)
```

| # | Step | Detail | Secrets |
|---|---|---|---|
| 1 | Checkout | `ref: main`, `persist-credentials: false` | none |
| 2 | `actions/setup-node@v6` | Node 22, npm cache on `web/package-lock.json` | none |
| 3 | Get the newest catalogue and profiles | `gh run list --workflow sync.yml --branch main --status success --limit 1`. No run: error "No successful Sync run with a catalogue yet. Turn on SYNC_ENABLED first." Downloads artifact `catalog`. If `jq '.repos \| length'` is below 1, the step fails and "the live site stays as it is". Copies `catalog.json` to `web/public/data/` and, if present, `profiles/` to `web/public/data/profiles`. | `GH_TOKEN` (`github.token`) |
| 4 | Get the briefs | `git ls-remote` on `data`. Exit 0: shallow clone, then replace `web/public/data/briefs` with the branch's `briefs/`. Exit 2: no branch yet, the committed sample briefs stay. Any other code stops the job. | none |
| 5 | Point the API rewrites at Render | Checks `API_ORIGIN` against `^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$` (a bare host, no scheme or path). Then `sed` replaces `__API_ORIGIN__` in `web/vercel.json` and fails if any placeholder is left. | none (variable `API_ORIGIN`) |
| 6 | Install | `npm ci` in `web/` | none |
| 7 | Get the project settings | `npx --yes vercel@69.10.0 pull --yes --environment=production --token="$VERCEL_TOKEN"`. The token is a command-line argument here. | `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` |
| 8 | Build | `vercel build --prod`. It runs dependency code (Vite and plugins), so it gets no token. | `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` only |
| 9 | Publish | `vercel deploy --prebuilt --prod --token="$VERCEL_TOKEN"`; writes the URL to the step output `url` | `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` |
| 10 | Remove older production deployments | See [4.4](#44-old-deployment-deletion) | `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` |
| 11 | setup-uv, Check the live site | Only if `vars.SITE_URL` is set. The step runs `uv sync --locked`, then `uv run python -m firstmerge_ai.ops.uptime --site "$SITE_URL" --out "$RUNNER_TEMP/check.md"`. A failing check fails the job. No `--api`, so this does not wake Render. | none (variable `SITE_URL`) |

### 4.4 Old-deployment deletion

Each Vercel deployment keeps its own copy of the public profiles at its own URL. Vercel's docs disagree on whether old production URLs are protected, so the workflow deletes them instead of relying on protection (D31).

Guards, each added after review (D31 "Found in review"):

1. **`pipefail`.** The job runs with `shell: bash`. Without it, a failed `curl` made `jq` see empty input and "remove 0" silently.
2. **The new URL must be a `*.vercel.app` host** (`^[a-z0-9.-]+\.vercel\.app$`). An empty URL would otherwise match every deployment, the new one included. On mismatch: error, nothing removed.
3. **The new deployment must be in the production list** (`jq any(.deployments[]; .url == $current)`). If not: error, nothing removed.
4. **The token goes to curl on stdin** (`curl -fsS -K -` with a header line), never as an argument, so it never appears in a process list.
5. **Team id handling.** `teamId=` is added to the query only when `VERCEL_ORG_ID` starts with `team_`; a personal account's id is not sent.

The step lists up to 100 production deployments (`/v6/deployments?projectId=...&target=production&limit=100`) and deletes every one whose URL differs from the new one (`DELETE /v13/deployments/<uid>`). Vercel may keep deleted deployments internally for a while; that is outside the project's control ([`../DEPLOY.md`](../DEPLOY.md) step 5).

### 4.5 Data freshness

D31 and the privacy page say deleted data usually leaves public pages within 5 hours (sync every 4 hours, briefs up to 45 minutes, then the deploy). That assumes every scheduled Sync starts on time. On 2026-12-29 Sync runs started 9–10 hours apart, so allow about 10 hours. The `catalog` artifact is kept 2 days.

---

## 5. The data branch

### Layout

The Briefs job owns the `data` branch. Its layout comes from `ai/src/firstmerge_ai/brief/store.py`:

```text
briefs/
  index.json                               one entry per issue: built, or failed with a reason
  ready.json                               which issues have a full tour or a keyword page
  <owner>__<repo>/<number>.json            one built brief (a full AI tour)
  keyword/<owner>__<repo>/<number>.json    one keyword page, for issues with no tour yet (D21)
```

Each brief records the commit it was built at, the prompt version, the model and the cited lines (D19). Files are written to a temp file and moved into place, so a reader never sees half a file.

### Who writes and reads it

| Actor | Access |
|---|---|
| Briefs workflow | Clones it, adds commits, plain `git push HEAD:data` with `github.token` (`contents: write`) |
| Deploy workflow | Shallow clone, read only; copies `briefs/` into the site |
| People | Read only. History and diffs show what each run changed, so a bad run can be seen and reverted (D19). |

`main` stays protected. The job token can push to `data` because `data` is not `main` (D19).

### Ruleset

[`../DEPLOY.md`](../DEPLOY.md) step 7: a branch ruleset named `data`, enforcement Active, target `data`, with:

- **Restrict deletions** and **Block force pushes** on. Together they keep the branch and its history, and the job's normal push still works.
- **Restrict updates** only if GitHub Actions can be added to the bypass list. Personal repositories may not offer it, and without the bypass the Briefs job could no longer push.

Without **Restrict updates**, anyone with write access to the repository can still push to `data` (D31, updated note). Only deletions and force pushes are blocked.

### Why profiles never go into git

Public profiles (`profiles/<login>.json`, D25) are user data. A user can delete them. Git history on a public repo keeps every committed file forever, so a deleted profile would stay readable. Profiles therefore live only in the Sync artifact (2-day retention) and in the current Vercel deployment; older deployments are deleted on each deploy (D31). Briefs hold no user data: they describe public issues and public code.

---

## 6. Render (API)

### Blueprint (`render.yaml`)

| Setting | Value | Why |
|---|---|---|
| `type` | `web` | |
| `name` | `firstmerge-api` | |
| `runtime` | `docker` | Runs `api/Dockerfile`, the image the load test measured (D30) |
| `plan` | `free` | 512 MB, sleeps after 15 minutes idle, hours shared with Prahari |
| `region` | `singapore` | Next to the Neon project's region |
| `dockerContext`, `dockerfilePath` | `./api`, `./api/Dockerfile` | |
| `healthCheckPath` | `/livez` | `health/LivenessController` answers without touching the database |
| `autoDeployTrigger` | `checksPass` | Rebuild only after CI passes on `main` |
| `buildFilter.paths` | `api/**` | Changes elsewhere never rebuild the API |

### Environment variables

| Key | Source |
|---|---|
| `SPRING_PROFILES_ACTIVE` | `prod`, written in `render.yaml` (also the Dockerfile default) |
| `SPRING_DATASOURCE_URL`, `SPRING_DATASOURCE_USERNAME`, `SPRING_DATASOURCE_PASSWORD` | dashboard (`sync: false`) |
| `FIRSTMERGE_PUBLIC_URL` | dashboard; the site's https address |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | dashboard; the production OAuth App |
| `GITHUB_TOKEN` | dashboard; the same value as the `FIRSTMERGE_GH_TOKEN` repository secret |

`sync: false` means Render asks for the value in the dashboard; it is never in the file. Optional settings with defaults in `application.yaml`: `PORT` (8080), `DB_POOL_SIZE` (5).

### The Docker image (`api/Dockerfile`)

- **Build stage** `eclipse-temurin:21-jdk`: downloads dependencies first (cache layer), packages the jar, and extracts Spring Boot layers (`-Djarmode=tools ... extract --layers`).
- **Run stage** `eclipse-temurin:21-jre`: a system user `firstmerge`, `curl` for the health check, the four layers copied in order (dependencies, loader, snapshot dependencies, application).
- **Env:** `PORT=8080`, `SPRING_PROFILES_ACTIVE=prod`, `MALLOC_ARENA_MAX=2`, and JVM flags tuned for 512 MB and 0.1 CPU: `-XX:MaxRAMPercentage=45`, G1 with periodic GC, one parallel and one concurrent GC thread, capped metaspace (160m), code cache (64m) and direct memory (64m), `-XX:TieredStopAtLevel=1`, `-Xss512k`, `-XX:+ExitOnOutOfMemoryError`, virtual-thread parallelism 4. The flags follow Prahari's.
- **Health check:** `curl -fsS http://localhost:${PORT}/livez` every 30 s, 5 s timeout, 3 retries, 120 s start period. Render uses its own `healthCheckPath`, also `/livez`.
- Runs as `USER firstmerge`, `EXPOSE 8080`.

### Cold starts

- Render free sleeps after 15 minutes idle (PLAN §9). The first request after that waits for the container to start.
- The load test measured 99 s from container start to ready at 0.1 CPU and 4 s at 1 CPU (`loadtest/results/2026-12-26-0.1cpu/summary.md`, `loadtest/results/2026-12-26-1cpu/summary.md`). The real cold start on Render has not been committed yet: `loadtest/results/coldstart.jsonl` does not exist. [`../DEPLOY.md`](../DEPLOY.md) describes how to measure it by hand with `ops/coldstart.py`.
- Vercel's proxy waits up to 120 s for the first byte, which covers a cold start (D31; the 120 s figure is quoted in `ops/coldstart.py`, not measured in the repo). The web app treats no answer, or a 502, 503 or 504, as a sleeping server (`ServerAsleep` in `web/src/lib/auth.ts`). It retries the account query up to 6 times, 10 s apart, and the track form says "The server is waking up. Try again in a minute."

### Why visitors never wake it

Visitors read only static files from Vercel: the catalogue, briefs and public profiles. Only signed-in actions (sign-in, tracking a PR, the profile switch, delete my data) go through the `/api`, `/oauth2` and `/login/oauth2` rewrites to Render (D11, D31). There is no keep-alive of any kind (`render.yaml` header, root `CLAUDE.md`), because the 750 free hours are shared with Prahari. The Uptime job wakes the API once a day; that is a check, not a keep-alive (D29). The API also moves the Spring Session cleanup to once an hour (`cleanup-cron: "0 17 * * * *"` in `application.yaml`), because the default every-minute job would keep Neon awake while the API is up.

### Startup checks (`api/.../config/ProductionSettings.java`)

Under the `prod` profile the server refuses to start, and names the problem in the log, when:

- `SPRING_DATASOURCE_URL` is blank or local: `localhost`, any `127.*`, `0.0.0.0`, `::1`, any host of a multi-host JDBC URL, or no host at all (pgjdbc reads that as localhost);
- `FIRSTMERGE_PUBLIC_URL` is local or not `https://`;
- `GITHUB_CLIENT_ID` or `GITHUB_CLIENT_SECRET` is missing.

With the `loadtest` profile also active, only the database check applies. Why (D31): the D30 review found that missing settings fell back to localhost. A failed deploy with a named setting is better than a server that runs against nothing.

Production logs are one JSON object per line in Elastic Common Schema, with the request id (`application-prod.yaml`, D29).

---

## 7. Vercel (site)

### Project setup

From [`../DEPLOY.md`](../DEPLOY.md) step 5:

- Import the repository, then **Git → Disconnect**. Only the Deploy workflow publishes.
- **Root Directory empty.** The workflow already runs inside `web/`; otherwise the CLI looks for `web/web`.
- Repository secrets `VERCEL_TOKEN` (scoped to the Hobby team, with an expiry), `VERCEL_ORG_ID` (the Team ID) and `VERCEL_PROJECT_ID`.
- Domain `firstmerge-one.vercel.app`. Changing it means changing the OAuth App, `FIRSTMERGE_PUBLIC_URL`, `SITE_URL` and the Open Graph tags in `web/index.html`.

### Rewrites (`web/vercel.json`)

| Source | Destination | Purpose |
|---|---|---|
| `/api/:path*` | `https://__API_ORIGIN__/api/:path*` | API calls (includes `POST /api/logout`) |
| `/oauth2/:path*` | `https://__API_ORIGIN__/oauth2/:path*` | Start of GitHub sign-in |
| `/login/oauth2/:path*` | `https://__API_ORIGIN__/login/oauth2/:path*` | OAuth callback |
| `/understand/:path*`, `/build/:path*`, `/merge`, `/u/:path*`, `/privacy` | `/index.html` | Client-side routes of the single-page app |

`__API_ORIGIN__` is a placeholder; Deploy step 5 fills it from the `API_ORIGIN` variable. The three API paths match the Vite dev proxy in `web/vite.config.ts`. A test (`web/src/lib/headers.test.ts`) checks that `vercel.json` sends exactly these three paths to `__API_ORIGIN__`, before the page routes. The test holds its own copy of the list; it does not read `vite.config.ts`, so a change to the dev proxy must also change the test.

**Why a rewrite, not CORS** (D27, D31): the browser sees one origin, so the session cookie, CSRF protection and the CSP's `connect-src 'self'` hold as tested. CORS stays off on the API.

### Headers

Applied to every path (`/(.*)`):

| Header | Value |
|---|---|
| `Content-Security-Policy` | `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https://avatars.githubusercontent.com; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests` |
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `DENY` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), payment=(), usb=()` |
| `Cross-Origin-Opener-Policy` | `same-origin` |

`vite preview` serves the same headers (`web/vite.config.ts` reads them from `vercel.json`), so the CSP is tested in a real browser before a deploy (PLAN 5a). The Uptime check fails if the live CSP lacks `frame-ancestors 'none'` or `script-src 'self'`.

### Deployment Protection

[`../DEPLOY.md`](../DEPLOY.md) step 5 says to check that Deployment Protection is **Standard Protection**. The workflow does not rely on it: it deletes older deployments anyway ([4.4](#44-old-deployment-deletion)). The first-deploy checklist includes opening an old deployment URL in a private window to confirm it is not public.

---

## 8. Neon (database)

- **Project:** `firstmerge`, Postgres 17, region AWS Asia Pacific (Singapore), separate from Prahari's ([`../DEPLOY.md`](../DEPLOY.md) step 1).
- **Who connects:** Sync (sync, track, export), Reviews, Backup, and the API on Render. Visitors never do.
- **Secrets:** `NEON_JDBC_URL`, `NEON_USERNAME`, `NEON_PASSWORD`. Render gets the same three values as `SPRING_DATASOURCE_*`.
- **Host:** [`../DEPLOY.md`](../DEPLOY.md) says to take the host from Neon's connection details. The repo does not say whether to use Neon's pooled or direct host.
- **Schema:** Flyway creates and migrates the tables on start (the first Render start creates them; [`../DEPLOY.md`](../DEPLOY.md) step 4). Details in [`LLD-api.md`](LLD-api.md).

### JDBC URL format pitfall

The URL must be exactly `jdbc:postgresql://<host>/<database>?sslmode=require`:

- It must start with `jdbc:postgresql://` and have no spaces. A plain `postgresql://` string fails at start with `'url' must start with "jdbc"`.
- No user or password in the URL. They come from `NEON_USERNAME` and `NEON_PASSWORD`, so the URL secret holds no credentials ([`../DEPLOY.md`](../DEPLOY.md) step 1).
- The backup and restore scripts strip `jdbc:` for libpq, and translate JDBC's `channelBinding=` to libpq's `channel_binding=`.

---

## 9. Backups and restore

### Backup flow (`scripts/backup.sh`)

```mermaid
flowchart LR
  Secrets["NEON_* and BACKUP_PASSPHRASE"] --> Script["backup.sh"]
  Script -- "strip jdbc:, fix channel_binding" --> PG["pg_dump in postgres:PG_VERSION-alpine, default 17"]
  PG -- "custom format, no session data" --> GPG["gpg AES256, passphrase on fd 3"]
  GPG --> File["firstmerge-YYYY-MM-DD.dump.gpg"]
  File --> Art[("artifact backup, 14 days")]
```

1. Requires `DATABASE_URL`, `PGUSER`, `PGPASSWORD`, `BACKUP_PASSPHRASE`; `PG_VERSION` defaults to `17`.
2. Turns the JDBC URL into a libpq URL (strip `jdbc:`, `channelBinding` → `channel_binding`).
3. Runs `pg_dump --format=custom --no-owner --no-privileges --exclude-table-data="spring_session*"` inside `postgres:${PG_VERSION}-alpine`. The URL is passed through the environment (`-e PGURL`), never as an argument, so it cannot show in `ps` or `docker inspect`.
4. Pipes the dump into `gpg --symmetric --cipher-algo AES256`, with the passphrase on file descriptor 3, not on the command line.
5. Prints the file size.

Why each choice (D29):

- **Encrypted:** artifacts of a public repository can be downloaded by any signed-in GitHub user. An unencrypted dump would publish every user's data.
- **No session rows:** they are short-lived login state. After a restore, everyone signs in again.
- **14 days, not 90:** a backup keeps deleted accounts, so retention is also how long "delete my data" takes to fully finish. The privacy page says so.
- **`PG_VERSION` must match Neon's major version.** A newer `pg_dump` writes settings an older server rejects on restore; the local test hit exactly that.
- **Not Neon's point-in-time restore:** the free plan keeps only a short window, and it lives in the same account as the data.

### Restore flow (`scripts/restore.sh`)

1. Requires the same four variables.
2. **Decrypts fully to a private temp file first** (`mktemp`, `chmod 600`, removed on exit). gpg checks integrity only at the end of the stream; streaming into `pg_restore --clean` could drop tables before a corrupt file is detected (D29 review finding).
3. Runs `pg_restore --no-owner --no-privileges --clean --if-exists --exit-on-error` in `postgres:${PG_VERSION}-alpine`, again with the URL in the environment.

`--clean` replaces the objects in the dump, so restore into a throwaway database first.

### Restore drill

Follow [`../RUNBOOK.md`](../RUNBOOK.md), "Restore the database from a backup": download the newest `backup` artifact, restore into a local `postgres:17-alpine` container, check row counts, then restore to a new Neon branch and point the API at it. Delete downloaded copies afterwards. A restore brings back accounts deleted after the backup; restore only to replace a lost or broken database. D29 records that the round trip was tested locally: data restored, sessions left out, a wrong passphrase refused.

The passphrase is the only protection against offline guessing. Generate it with `openssl rand -base64 32` and keep it also in a password manager ([`../RUNBOOK.md`](../RUNBOOK.md)).

---

## 10. Uptime checks and alerting

### What `ai/src/firstmerge_ai/ops/uptime.py` checks

| Check | Request | Passes when |
|---|---|---|
| Home page | `GET <site>/` | HTTP 200 and the body contains `id="root"` |
| Security headers | (same response; checked only when the home page passed) | CSP contains `frame-ancestors 'none'` and `script-src 'self'` |
| Privacy page | `GET <site>/privacy` | HTTP 200 |
| Catalogue data | `GET <site>/data/catalog.json` | HTTP 200, valid JSON with `generatedAt` and `repos`, at least one repo, and under 12 hours old |
| API live | `GET <api>/livez` (only with `--api`) | HTTP 200 within 120 s |
| API ready (database) | `GET <api>/actuator/health/readiness` (only with `--api`) | HTTP 200 within 120 s. Readiness reflects the app's state, not a live database query: the default readiness group holds only `readinessState` |

Details:

- **12 hours** is three missed syncs on the requested schedule (`CATALOG_MAX_AGE`). With the 9–10 hour gaps seen in practice, one dropped run can trigger it.
- **120 s** covers a sleeping Render instance (`API_TIMEOUT`).
- Site requests use a 30 s timeout, follow redirects, and send `User-Agent: firstmerge-uptime`.
- A network error becomes a failed check with a short text; it never crashes the run.
- The script prints a Markdown table (`Check | Result | Detail`), writes it to `--out`, and exits 1 if any check failed.

### The issue lifecycle (`uptime.yml`)

```mermaid
flowchart TD
  Run["Run the checks, continue-on-error"] --> Outcome{"outcome"}
  Outcome -- "failure" --> Label["gh label create uptime --force"]
  Label --> Open{"open issue labelled uptime?"}
  Open -- "yes" --> Comment["comment the report"]
  Open -- "no" --> Create["create issue: Uptime check failed"]
  Comment --> Fail["exit 1: the run shows red"]
  Create --> Fail
  Outcome -- "success" --> Close["close every open uptime issue: All checks pass again."]
```

- If the report file is empty (the checker could not run), the issue body says "The uptime check could not run. See the workflow log."
- One issue at a time: later failures comment on it, and the first passing run closes it.
- Why an issue, not email (D29): it has history, closes itself, and needs no mail service.
- Limit: a daily check finds an outage within 24 hours, not minutes. D29 accepts that for a project with no SLA.

What each failure means and what to do: [`../RUNBOOK.md`](../RUNBOOK.md), "The uptime issue says…".

Deploy also runs the site part of this checker after each publish ([4.3](#43-steps), step 11).

---

## 11. Load testing

Load testing is local, not a workflow (D30). It measures the exact API image under Render free's limits.

### How `loadtest/run.sh` works

1. `CPUS` (default `0.1`) and `PEAK` (default 20 users) set the limits. Output goes to `loadtest/results/<UTC date>-<CPUS>cpu/`.
2. Builds `api/` as `firstmerge-api:load` (kept for the next run).
3. Creates a private Docker network and starts `postgres:17-alpine`.
4. **Capacity run.** Starts the API with `--cpus $CPUS --memory 512m --memory-swap 512m`, profiles `prod,loadtest`, and `--firstmerge.rate-limits.enabled=false`. It is published on `127.0.0.1:18080` only. The script polls `/actuator/health/readiness` (gives up after 300 s or if the container stops) and records the seconds from container start to ready. It seeds the committed catalogue (`seed.py`; 60 repos and 1,309 open issues in the 2026-12-26 runs), samples memory every 2 s, and runs `capacity.js` in `grafana/k6:latest`.
5. **Flood run.** Restarts the API with rate limits on and runs `flood.js`.
6. Writes `environment.json` (run date, CPU and memory limits, seconds to ready, idle memory, peak memory of each run, OOM kill, host) and `summary.md` (`summary.py`).
7. A trap removes every container, volume and network.

k6 exit code 99 means a threshold was crossed; that is a result written to `summary.md`. Any other k6 error fails the run.

| Test | Rate limits | Load | Thresholds (set before the run) |
|---|---|---|---|
| `capacity.js` | off | ramp 1 → 5 → 20 users over 130 s; 45% `/api/v1/issues?limit=50`, 20% the same with a `stack` filter, 25% `/api/v1/repos`, 10% `/livez` | failed rate < 1%; p95 < 1000 ms per endpoint |
| `flood.js` | on | one client, 20 requests a second for 30 s on `/api/v1/repos` (`RATE`, default 20) | p95 < 5000 ms for 200s and for 429s. Two k6 checks (not thresholds) also record that every answer is 200 or 429 and every 429 has `Retry-After`. |

Rate limits are switched off only with the `loadtest` profile; otherwise the API refuses to start (D30). Not tested, on purpose: Vercel's CDN (fair-use rules) and the real Render service (shared hours). The database runs next to the API, so Neon's network latency is not included (`loadtest/README.md`).

### Latest numbers

Run on 2026-12-26 on Darwin arm64.

| Measure | 0.1 CPU, 512 MB | 1 CPU, 512 MB |
|---|---|---|
| Start to ready (database included) | 99 s | 4 s |
| Idle memory | 181.6 MiB | 168.9 MiB |
| Peak memory, capacity | 265.7 MiB | 240.2 MiB |
| Peak memory, flood | 215.3 MiB | 178.0 MiB |
| Killed for memory | no | no |
| Capacity: requests, average rate, failed | 3,197 at 24.6/s, 0.00% | 175,590 at 1350.6/s, 0.00% |
| `issues` median / p95 / p99 | 402 / 1,097 / 1,500 ms | 2 / 65 / 73 ms |
| `repos` median / p95 / p99 | 398 / 1,003 / 1,707 ms | 3 / 64 / 72 ms |
| `livez` median / p95 / p99 | 101 / 402 / 764 ms | 0 / 2 / 61 ms |
| Flood: allowed / refused (429) | 90 / 466 of 556 | 89 / 512 of 601 |
| Flood: 200 median / p95 | 6,525 / 13,021 ms | 6 / 11 ms |
| Flood: 429 median / p95 | 124 / 1,312 ms | 2 / 4 ms |
| Thresholds crossed | capacity `issues` and `repos` p95, flood 200 p95 | none |

Sources: `loadtest/results/2026-12-26-0.1cpu/summary.md` (0.1 CPU column) and `loadtest/results/2026-12-26-1cpu/summary.md` (1 CPU column).

What the numbers mean (D30): memory peaks near half of 512 MB, so CPU is the limit, not memory. At 0.1 CPU even 429 refusals use the CPU quota, so a flood slows allowed requests. That is one reason anonymous traffic is static files and never reaches the API. Docker's CPU quota on a Mac only approximates Render's; treat 0.1 CPU figures as an order of magnitude.

---

## 12. Secrets and variables inventory

Names only. Never paste a value into chat or a file. Set repository secrets with `gh secret set NAME` (it prompts and hides the value) or in Settings; set Render values in the Render dashboard ([`../DEPLOY.md`](../DEPLOY.md)). The repository owner sets all of them.

### GitHub repository secrets

| Name | Used by (step) | Purpose |
|---|---|---|
| `FIRSTMERGE_GH_TOKEN` | Sync: "Run sync job", "Refresh tracked pull requests" (as `GITHUB_TOKEN`) | Fine-grained PAT, public repositories read-only |
| `NEON_JDBC_URL` | Sync: sync, track, export steps (as `SPRING_DATASOURCE_URL`); Reviews: "Explain new reviews"; Backup: "Dump and encrypt" (as `DATABASE_URL`) | JDBC URL without credentials |
| `NEON_USERNAME` | Same steps as above (as `SPRING_DATASOURCE_USERNAME` / `PGUSER`) | Database user |
| `NEON_PASSWORD` | Same steps as above (as `SPRING_DATASOURCE_PASSWORD` / `PGPASSWORD`) | Database password |
| `GROQ_API_KEY` | Briefs: "Build briefs"; Reviews: "Explain new reviews" | LLM provider |
| `GEMINI_API_KEY` | Briefs: "Build briefs"; Reviews: "Explain new reviews" | LLM provider |
| `GITHUB_MODELS_TOKEN` | Briefs: "Build briefs"; Reviews: "Explain new reviews" | Optional third LLM provider |
| `BACKUP_PASSPHRASE` | Backup: "Dump and encrypt" | Backup encryption |
| `VERCEL_TOKEN` | Deploy: "Get the project settings", "Publish", "Remove older production deployments" | Vercel CLI and API |
| `VERCEL_ORG_ID` | Deploy: same three steps plus "Build" | Vercel Team ID |
| `VERCEL_PROJECT_ID` | Deploy: same three steps plus "Build" | Vercel Project ID |

The automatic `github.token` is used by Briefs (artifact download, `GITHUB_TOKEN` for the batch, push to `data`), Deploy ("Get the newest catalogue and profiles") and Uptime (issues). Its rights come from each workflow's `permissions:` block.

### GitHub repository variables

| Name | Used by | Value |
|---|---|---|
| `SYNC_ENABLED` | Sync gate | `true` to run |
| `BRIEFS_ENABLED` | Briefs gate | `true` to run |
| `REVIEWS_ENABLED` | Reviews gate | `true` to run |
| `DEPLOY_ENABLED` | Deploy gate | `true` to run |
| `BACKUP_ENABLED` | Backup gate | `true` to run |
| `UPTIME_ENABLED` | Uptime gate | `true` to run |
| `API_ORIGIN` | Deploy: "Point the API rewrites at Render" | Render host only, such as `firstmerge-api.onrender.com` |
| `SITE_URL` | Deploy: "Check the live site"; Uptime: "Run the checks" | `https://firstmerge-one.vercel.app` |
| `API_URL` | Uptime: "Run the checks" (optional) | `https://` plus the Render host |
| `PG_VERSION` | Backup: "Dump and encrypt" (optional) | Postgres major version, default `17` |

### Render environment

| Name | Set in |
|---|---|
| `SPRING_PROFILES_ACTIVE` | `render.yaml` (`prod`) |
| `SPRING_DATASOURCE_URL`, `SPRING_DATASOURCE_USERNAME`, `SPRING_DATASOURCE_PASSWORD` | Render dashboard |
| `FIRSTMERGE_PUBLIC_URL` | Render dashboard |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | Render dashboard (production OAuth App; not GitHub secrets) |
| `GITHUB_TOKEN` | Render dashboard (same value as `FIRSTMERGE_GH_TOKEN`) |

Vercel holds no FirstMerge secrets. The site is static, and the Render host is written into `vercel.json` at build time.

---

## 13. Security in the pipeline

### 13.1 gitleaks

CI runs gitleaks v8.24.3 over the full git history with `.gitleaks.toml`:

- `[extend] useDefault = true`: all default rules apply.
- **Path allowlist:**
  - `\.env\.example$` and `ai/tests/fixtures/`: example env files and test fixtures.
  - `^web/public/data/briefs/index\.json$` and `^briefs/index\.json$`: the brief index holds git blob ids (40 hex characters) keyed by file path. A path such as `UserOauth2Settings.vue` made the generic-api-key rule read one as a key. The `web/public` file stays in history; the second path is the same index on the `data` branch.
- **Line allowlist** (`regexTarget = "line"`):
  - `api_key=abcdef123456789`: a dummy value quoted from a public code review in the review-explainer eval set. Allowed by exact value, not by file, so a real key added to the eval files is still caught.
  - `^\s*"(commitSha|blobOid)": "[0-9a-f]{40}",?\s*$`: the git ids every brief and keyword page records. Allowed by that exact line shape only, so any other value in a brief is still scanned.

Why narrow: every allowlist entry is a hole in the scan. Matching an exact value or an exact line shape, instead of whole files or folders, keeps the rest of those files scanned.

### 13.2 Secrets per step

- **Each secret is set only on the step that uses it** (D31 review). Install steps (`npm ci`, `uv sync`) run package install scripts and never see a repository secret. One exception to note: Uptime sets `GH_TOKEN` (the automatic `github.token`, with `issues: write`) at job level, so its `uv sync` step can see that token.
- **The Vercel build gets no token.** It runs dependency code (Vite and plugins) and works from the settings `vercel pull` already fetched.
- **`persist-credentials: false`** on the checkouts of Briefs, Reviews, Deploy, Backup and Uptime, so the token is not left in `.git/config` for later steps. Briefs pushes with an explicit token URL instead (`https://x-access-token:${GH_TOKEN}@github.com/...`). Sync, CI and CodeQL keep the default.
- **Some tokens stay off the command line, not all.** The Vercel token goes to curl on stdin in the deletion step, and the database URL goes to Docker through the environment. But the Vercel CLI gets the token as `--token="$VERCEL_TOKEN"` in the pull and publish steps, and Briefs puts `github.token` in the push URL. GitHub masks both in logs; on a hosted runner nothing else shares the process list.
- **Inputs reach the shell through `env`**, not `${{ }}` inside scripts (D19).
- **No secrets on pull requests.** Briefs and Reviews run only on `workflow_run` from Sync on `main` or by hand, so secrets never meet untrusted PR code (D19). CI uses no secrets.
- **Least privilege:** every workflow sets `permissions:` explicitly. Only Briefs has `contents: write`, only Uptime `issues: write`, only CodeQL `security-events: write`.

### 13.3 No keep-alive pings

Root `CLAUDE.md`: "No keep-alive pings (Render hours are shared with Prahari)." The only scheduled request to Render is the daily Uptime check. Deploy's live-site check does not pass `--api`. The cold-start script must never be scheduled ([`../DEPLOY.md`](../DEPLOY.md)).

### 13.4 Claude agent hooks

`.claude/settings.json` wires two hooks for the coding agent:

- **`PreToolUse` → `.claude/hooks/guard.py`** on Read, Edit, Write, MultiEdit, NotebookEdit and Bash. It exits 2 (blocked, with a reason) when:
  - a file tool touches a secret file (`.env` or `.env.<name>` except `.env.example`, `*.pem`, `id_rsa*`, `*private-key*` or `*private_key*`);
  - a shell command would print one (`cat`, `less`, `head`, `tail`, `grep`, `rg`, `sed`, `awk`, `base64`, `cp`, `scp` and a few more on those names);
  - a write tool (not Read) targets a Flyway migration that already exists on `origin/main`;
  - a write tool targets a holdout eval set (`evals/**/*holdout*`).
- **`PostToolUse` → `.claude/hooks/format.py`** on Edit, Write and MultiEdit runs `ruff format` and `ruff check --fix` on edited Python files under `ai/`. It never blocks; it exits 1 only to show lint problems ruff could not fix.

The settings also deny reading `.env` files and `*.pem`, `git push origin main`, force pushes, `gh pr merge` and `gh repo delete`. CI's `hooks` job runs `.claude/hooks/test_guard.py` (eight test cases), so a change that breaks one of the tested blocks fails the build.

---

## 14. Operating it

| Task | How | Reference |
|---|---|---|
| Turn a job on or off | Settings → Secrets and variables → Actions → Variables: set `<NAME>_ENABLED` to `true`, or anything else to stop it. Turn on in order: Sync, Briefs, Deploy, then the rest. | [`../DEPLOY.md`](../DEPLOY.md) "Turning it on" |
| Run a job now | Actions → the workflow → Run workflow. Briefs and Reviews accept `max_new` and `dry_run`. **Do not start Briefs by hand once the `data` branch is filled:** a manual run reads the committed 60-repo sample, so most stored pages look gone. The batch stops with an error when that is more than half of them, and deletes them when it is less. To rebuild briefs, run Sync; Briefs follows it. | this file, section 2 |
| Rerun a failed job | Actions → the failed run → Re-run jobs. A failed Sync publishes nothing; the site keeps the last good catalogue. | [`../RUNBOOK.md`](../RUNBOOK.md) "Where to look" |
| Publish the site without new data | Run Deploy by hand. It uses the newest successful Sync artifact; artifacts expire after 2 days, after which Deploy fails until Sync runs again. | section 4 |
| React to an uptime issue | Read the failed row and follow the runbook entry. The issue closes itself on the next passing run. | [`../RUNBOOK.md`](../RUNBOOK.md) "The uptime issue says…" |
| Roll back the site | Revert the bad change on `main` through a PR, then let Deploy run or start it by hand. Vercel's rollback usually has no target: Deploy deletes older production deployments. | [`../RUNBOOK.md`](../RUNBOOK.md) |
| Rotate a token or key | Create the new value at the provider, then `gh secret set NAME` (or the Render dashboard for Render values). `FIRSTMERGE_GH_TOKEN` and Render's `GITHUB_TOKEN` hold the same value; update both. | [`../DEPLOY.md`](../DEPLOY.md) steps 2–6 |
| Restore a backup | Download the `backup` artifact, restore into a throwaway database, check, then restore to a new Neon branch. Then update both Render's `SPRING_DATASOURCE_*` and the `NEON_*` repository secrets. | [`../RUNBOOK.md`](../RUNBOOK.md) "Restore the database from a backup" |
| Change the Render host or site domain | Update `API_ORIGIN`, `API_URL`, `SITE_URL`, the OAuth App, `FIRSTMERGE_PUBLIC_URL` and the Open Graph tags. | [`../DEPLOY.md`](../DEPLOY.md) step 5 |
| Measure the cold start | Run `ops/coldstart.py` by hand after 30 idle minutes, three times. Never schedule it. | [`../DEPLOY.md`](../DEPLOY.md) "Checks after the first deploy" |
| Find an error a user reports | Search Render logs for `"requestId":"<code>"`. | [`../RUNBOOK.md`](../RUNBOOK.md) |

When changing a workflow:

- Keep the gate `if:` on the job, explicit `permissions:`, and per-step secrets.
- Pin new first-party actions by major tag and third-party actions by SHA with a version comment.
- Run the `verify` skill before opening a PR. It lints workflows with `rhysd/actionlint` in Docker; CI itself does not run actionlint.
- Do not add a `pull_request` trigger to any workflow that uses secrets.

---

## 15. Free-tier limits and cost model

Limits as stated in the repo (PLAN §8 table and §9, D13, D19, D31). Free tiers change; if one does, flag it rather than switching to a paid option (root `CLAUDE.md`).

| Service | Limit stated in the repo | How the design stays inside |
|---|---|---|
| GitHub Actions | Free on public repositories; 6 hours per job | The repo stays public. Sync's timeout is 300 minutes, under the 6-hour job limit. All batch work runs here, not on Render. |
| Actions artifacts | Downloadable by any signed-in user on a public repo | Catalogue kept 2 days; backups encrypted and kept 14 days. |
| Render free | 512 MB RAM (0.1 CPU per `api/Dockerfile`), sleeps after 15 minutes idle, 750 instance hours a month shared by all free services, Prahari included | Only signed-in actions reach Render. No keep-alive. Sync, briefs and reviews run in Actions. One uptime request a day. The FastAPI service is not deployed (D31). |
| Neon free | 1 GB storage, 100 CU-hours a month, scales to zero after 5 minutes | Only Actions jobs and signed-in users wake it. Hourly session cleanup instead of every minute. Briefs live on the `data` branch, not in Neon (D19). |
| Vercel Hobby | Personal, non-commercial use only; 100 GB transfer a month | Portfolio, no ads. Static JSON of a few MB. About six deploys a day, "well inside Vercel Hobby's limits" (D31). |
| GitHub API | 5,000 GraphQL points an hour (sync token) | Sync every 4 hours with a read-only token. |
| LLM free tiers | Groq about 100 requests a day (D19); quotas change without notice | At most 15 briefs per run (about 90 a day), provider chain, keyword pages that need no LLM (D21). |

### Cost model

- **Cost grows with issues and tracked PRs, not visitors** (D21, D22). Every visitor read is a static file from Vercel's CDN.
- **Neon wakes** for each Sync (six a day), each Reviews run, the nightly Backup, the daily readiness check, and signed-in requests.
- **Render wakes** for signed-in actions and once a day for Uptime. Deploys never touch Render.
- **Money spent:** none. No service needs a card or a paid plan (root `CLAUDE.md`).

---

## 16. System design concepts in this document

A learning aid. Each concept links to its explanation in [`../LEARNING.md`](../LEARNING.md).

| Concept | Where it shows up here | Why it matters |
|---|---|---|
| [C2. Static content and CDNs](../LEARNING.md#c2-static-content-and-cdns) | Visitors read only static JSON from Vercel ([6](#why-visitors-never-wake-it), [15](#15-free-tier-limits-and-cost-model)) | Reads from a CDN cost nothing and never wake a server. |
| [C8. Configuration and secrets](../LEARNING.md#c8-configuration-and-secrets) | Gate variables, per-step secrets, `sync: false` on Render, the inventory ([12](#12-secrets-and-variables-inventory), [13.2](#132-secrets-per-step)) | Code ships before accounts exist, and each secret reaches only the step that needs it. |
| [C11. Batch jobs and scheduling](../LEARNING.md#c11-batch-jobs-and-scheduling) | Cron triggers for Sync, Backup, Uptime and CodeQL; job mode of the API jar ([2](#2-scheduled-and-data-workflows)) | Heavy work runs on a schedule in free CI minutes, not on the request path. |
| [C14. Rate limiting with token buckets](../LEARNING.md#c14-rate-limiting-with-token-buckets) | The flood test and its 429s ([11](#11-load-testing)) | A test proves the limiter refuses fast and says when to retry. |
| [C15. Timeouts, retries and backoff](../LEARNING.md#c15-timeouts-retries-and-backoff) | `timeout-minutes` on every job, `--max-minutes` on batches, 120 s API timeout in the uptime check | A stuck job or a sleeping server ends in a bounded time. |
| [C18. Atomic writes](../LEARNING.md#c18-atomic-writes) | Brief store writes through a temp file and a rename ([5](#5-the-data-branch)) | A killed job never leaves half a file, so a partial run can still be pushed. |
| [C19. Web security: XSS, CSRF and CSP](../LEARNING.md#c19-web-security-xss-csrf-and-csp) | `vercel.json` headers and the same-origin rewrite ([7](#7-vercel-site)) | One origin and a strict CSP keep cookies and CSRF protection working without CORS. |
| [C20. Deleting data: cascades and retention](../LEARNING.md#c20-deleting-data-cascades-and-retention) | 2-day catalogue artifact, 14-day backups, old deployments deleted ([4.4](#44-old-deployment-deletion), [9](#9-backups-and-restore)) | Retention decides how long "delete my data" really takes. |
| [C21. Health checks: liveness and readiness](../LEARNING.md#c21-health-checks-liveness-and-readiness) | `/livez` for Render and Docker, readiness in the uptime check ([6](#6-render-api), [10](#10-uptime-checks-and-alerting)) | Liveness restarts a dead process; readiness says startup finished (Flyway reached the database), but it does not query the database again. |
| [C22. Logging and correlation ids](../LEARNING.md#c22-logging-and-correlation-ids) | ECS JSON logs with `requestId`; searching Render logs for a user's code ([14](#14-operating-it)) | One id turns a user's report into one log line. |
| [C23. Designing for cost and free-tier limits](../LEARNING.md#c23-designing-for-cost-and-free-tier-limits) | Free-tier table, shared Render hours, no keep-alive ([15](#15-free-tier-limits-and-cost-model)) | Each limit shaped where work runs and how often. |
| [C24. Cold starts and scale to zero](../LEARNING.md#c24-cold-starts-and-scale-to-zero) | Render sleeps after 15 minutes, Neon after 5; measured start times ([6](#cold-starts)) | Scale to zero is free, but the first request pays the wake-up. |
| [C25. Graceful degradation and fallbacks](../LEARNING.md#c25-graceful-degradation-and-fallbacks) | Deploy runs when Briefs failed; a failed Sync publishes nothing; keyword pages without an LLM ([2.2](#22-briefs-githubworkflowsbriefsyml), [4.1](#41-triggers-and-guards)) | A broken step keeps the last good site instead of blanking it. |
| [C27. Eventual consistency and freshness](../LEARNING.md#c27-eventual-consistency-and-freshness) | "Usually within 5 hours" and the 12-hour catalogue age check ([4.5](#45-data-freshness), [10](#10-uptime-checks-and-alerting)) | The site lags the database by design, and the lag has a stated bound and an alarm. |
| [C28. Pipelines as a chain of jobs](../LEARNING.md#c28-pipelines-as-a-chain-of-jobs) | Sync → Briefs → Deploy through `workflow_run` and artifacts ([1](#1-overview-the-job-chain)) | Each job does one thing and hands a file to the next. |
| [C29. Immutable builds and deploys](../LEARNING.md#c29-immutable-builds-and-deploys) | `vercel build` then `deploy --prebuilt`; the same Docker image is load-tested and deployed ([4.3](#43-steps), [6](#the-docker-image-apidockerfile)) | What was built and tested is exactly what goes live. |
| [C30. Defense in depth](../LEARNING.md#c30-defense-in-depth) | Least-privilege permissions, SHA pins, gitleaks, CodeQL, agent hooks, deletion guards ([13](#13-security-in-the-pipeline)) | Several cheap layers catch what any single one misses. |
| [C36. Capacity planning and load testing](../LEARNING.md#c36-capacity-planning-and-load-testing) | k6 runs at 0.1 and 1 CPU under 512 MB ([11](#11-load-testing)) | Numbers show CPU, not memory, is the limit on Render free. |
| [C37. Backups, restore, RPO and RTO](../LEARNING.md#c37-backups-restore-rpo-and-rto) | Nightly encrypted dump, decrypt-first restore, restore drill ([9](#9-backups-and-restore)) | A backup counts only if a tested restore exists; nightly means up to a day of data loss. |
| [C38. Privacy by design](../LEARNING.md#c38-privacy-by-design) | Profiles never committed to git; encrypted backups; old deployments removed ([5](#why-profiles-never-go-into-git)) | Where data is stored decides whether it can ever be deleted. |
