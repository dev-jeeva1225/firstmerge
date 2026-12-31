# LLD: the Spring Boot API (`api/`)

The API is one Spring Boot jar with two jobs. As a **web server** on Render, it handles sign-in, PR tracking, the owner's profile switch, "delete my data", and a small public catalogue API meant for scripts. As a **batch job** in GitHub Actions, the same jar syncs GitHub data into Postgres, refreshes tracked PRs and exports the static files the web app reads. Anonymous visitors never call it: they read `catalog.json` and `profiles/<login>.json` from the CDN (D11). This document covers each package, table, endpoint, rule and test, so a new engineer can own the API. Every fact here comes from the code under `api/` or from `../../DECISIONS.md`.

## Contents

1. [Purpose and boundaries](#1-purpose-and-boundaries)
2. [Stack, runtime and memory](#2-stack-runtime-and-memory)
3. [Package map](#3-package-map)
4. [Runtime modes: server and jobs](#4-runtime-modes-server-and-jobs)
5. [Database](#5-database)
6. [GitHub sync](#6-github-sync)
7. [Health scoring](#7-health-scoring)
8. [Claim detection](#8-claim-detection)
9. [Export job](#9-export-job)
10. [HTTP endpoints](#10-http-endpoints)
11. [Auth and sessions](#11-auth-and-sessions)
12. [PR tracking](#12-pr-tracking)
13. [Profiles](#13-profiles)
14. [Rate limiting](#14-rate-limiting)
15. [Cross-cutting concerns](#15-cross-cutting-concerns)
16. [Testing](#16-testing)
17. [How to extend](#17-how-to-extend)
18. [System design concepts in this document](#18-system-design-concepts-in-this-document)
19. [Known gaps and oddities](#19-known-gaps-and-oddities)

Related documents: [HLD.md](HLD.md), [LLD-web.md](LLD-web.md), [LLD-ai.md](LLD-ai.md), [LLD-pipelines.md](LLD-pipelines.md), [DESIGN-DECISIONS.md](DESIGN-DECISIONS.md), [../DEPLOY.md](../DEPLOY.md), [../RUNBOOK.md](../RUNBOOK.md), [../../DECISIONS.md](../../DECISIONS.md). Module rules: `api/CLAUDE.md`.

---

## 1. Purpose and boundaries

### What the API owns

- The curated repo catalogue in Postgres: repos, open beginner issues, PR history, repo health, claims.
- The GitHub sync (GraphQL) that fills it.
- The static export (`catalog.json`, `profiles/<login>.json`) that the web app reads.
- GitHub sign-in (OAuth, no scope) and sessions (Spring Session JDBC).
- PR tracking for signed-in users, including reading review explanations that the Python job wrote.
- The opt-in public profile switch and owner preview.
- Delete my data (`DELETE /api/me`).
- A read-only catalogue API under `/api/v1/**`, for scripts.

### What the API does NOT do

| Not done here | Where it happens | Why |
|---|---|---|
| Serve pages or catalogue data to anonymous visitors | Vercel CDN serves `catalog.json` and profile files | Render free sleeps after 15 minutes and a cold start takes one to two minutes (D11, D30) |
| Build briefs or code tours | Python batch job in `ai/`, stored as static JSON on the `data` branch (D19) | Keeps LLM calls in one client and the API small |
| Write review explanations | Python job `ai/src/firstmerge_ai/review/batch.py` is the only writer of `review_explanation` (D24) | One LLM client; avoids two writers on one column |
| Call any LLM | Nowhere in `api/` | AI rule 7 in the root `CLAUDE.md` |
| Run scheduled work inside the server | GitHub Actions `sync.yml` runs the jar in job mode (D13) | Saves Render hours and the 512 MB budget |
| Store a user's GitHub token | Never stored (D22) | All tracked data is public; the app's token reads it |
| CORS | Off; the API is same-origin behind the Vercel rewrite (D27) | Smallest surface |
| Receive webhooks | Polling only (D23) | A webhook needs a GitHub App on repos we do not own, and an awake server |

The web app checks the `fm_signed_in` hint cookie before it calls the API at all. Without that cookie, a visitor's browser never wakes the server (D22).

---

## 2. Stack, runtime and memory

### Stack (from `api/pom.xml`)

| Item | Version or detail |
|---|---|
| Java | 21 (`java.version`) |
| Spring Boot parent | `spring-boot-starter-parent` 4.2.1 |
| Web | `spring-boot-starter-webmvc`, virtual threads on (`spring.threads.virtual.enabled: true`) |
| HTTP client | `spring-boot-starter-restclient` (`RestClient` on the JDK `HttpClient`) |
| Data access | `spring-boot-starter-jdbc` with `JdbcClient` and `NamedParameterJdbcTemplate`. No JPA |
| Migrations | `spring-boot-starter-flyway`, `flyway-database-postgresql` |
| Database driver | `org.postgresql:postgresql` (runtime). Postgres 16 in tests, Neon in production |
| Validation | `spring-boot-starter-validation` |
| Security | `spring-boot-starter-security-oauth2-client` |
| Sessions | `spring-boot-starter-session-jdbc` |
| Health | `spring-boot-starter-actuator` (only `health` exposed) |
| Rate limits | `com.bucket4j:bucket4j_jdk17-core` 8.23.0 |
| JSON | Jackson 3 (`tools.jackson.databind`), from Boot |
| Tests | `spring-boot-starter-webmvc-test`, `spring-boot-starter-security-test`, `spring-boot-testcontainers`, `testcontainers-postgresql`, `testcontainers-junit-jupiter`, `wiremock-standalone` 3.13.2 |

Artifact: `dev.firstmerge:firstmerge-api:0.1.0-SNAPSHOT`, MIT licence.

### Memory budget

The server must run on Render free: 512 MB total and 0.1 CPU. Measured numbers from `DECISIONS.md`:

- D22: with these JVM flags and a 230 MB heap, the API started in 1.7 s and held 218 MB RSS after a few requests (local, full CPU).
- D30: under Docker limits of 0.1 CPU and 512 MB, memory peaked at 266 MiB. Start to ready took 99 s at 0.1 CPU, 4 s at 1 CPU. CPU, not memory, is the limit.

Rule from `api/CLAUDE.md`: rerun `loadtest/run.sh` after adding a dependency or a heavy query, and commit the result.

### Dockerfile (`api/Dockerfile`)

Two stages:

1. **Build** on `eclipse-temurin:21-jdk`. It runs `./mvnw dependency:go-offline`, then `package -DskipTests`, then extracts the jar into layers with `java -Djarmode=tools -jar app.jar extract --layers`.
2. **Runtime** on `eclipse-temurin:21-jre`. It creates a system user `firstmerge`, installs `curl` for the health check, and copies the four layers (dependencies, spring-boot-loader, snapshot-dependencies, application).

Runtime settings:

| Setting | Value | Purpose |
|---|---|---|
| `PORT` | 8080 | `server.port` reads it |
| `SPRING_PROFILES_ACTIVE` | `prod` | ECS JSON logs and `ProductionSettings` checks |
| `MALLOC_ARENA_MAX` | 2 | Fewer glibc arenas, less native memory |
| `-XX:MaxRAMPercentage=45` | | Heap at 45% of the container limit |
| `-XX:+UseG1GC -XX:G1PeriodicGCInterval=30000` | | G1, with a periodic GC every 30 s to return memory |
| `-XX:MinHeapFreeRatio=10 -XX:MaxHeapFreeRatio=30` | | Shrink the heap more eagerly |
| `-XX:ParallelGCThreads=1 -XX:ConcGCThreads=1` | | One GC thread each, for 0.1 CPU |
| `-XX:MaxMetaspaceSize=160m` | | Cap class metadata |
| `-XX:ReservedCodeCacheSize=64m` | | Cap JIT code cache |
| `-XX:MaxDirectMemorySize=64m` | | Cap direct buffers |
| `-XX:TieredStopAtLevel=1` | | C1 only: faster start, less memory |
| `-Xss512k` | | Smaller thread stacks |
| `-XX:+ExitOnOutOfMemoryError` | | Crash and restart instead of running degraded |
| `-Djdk.virtualThreadScheduler.parallelism=4` | | Carrier threads for virtual threads |
| `HEALTHCHECK` | `curl -fsS http://localhost:${PORT}/livez` every 30 s, 5 s timeout, 3 retries, 120 s start period | Liveness only; never touches the database |
| `USER` | `firstmerge` | Not root |
| `ENTRYPOINT` | `java -jar app.jar` | Runs the extracted layers; `EXPOSE 8080` |

All the `-X`/`-D` flags are set in one `JAVA_TOOL_OPTIONS` environment variable.

The flags follow Prahari's Dockerfile (`api/CLAUDE.md`). Render uses this image through `render.yaml` with health check path `/livez` (D31). See [../DEPLOY.md](../DEPLOY.md).

---

## 3. Package map

All code is under `api/src/main/java/dev/firstmerge/api/`.

| Package | Class | Responsibility |
|---|---|---|
| (root) | `FirstMergeApplication` | Entry point. In job mode it calls `System.exit` when the job ends, so an Actions step never hangs |
| `auth` | `SecurityConfig` | OAuth2 login with no scope, session cookie, CSRF (SPA mode), logout, 401/403 ProblemDetails, `fm_signed_in` hint cookie, `NotStored` token repository |
| `auth` | `SessionUser` | The only principal kept in a session: GitHub id, login, name, avatar. `getName()` returns `github:<id>` |
| `auth` | `MeController` | `GET /api/me` and `DELETE /api/me` |
| `auth` | `UserDao` | Upsert `app_user` on sign-in; delete user and every session |
| `catalog` | `CatalogDao` | All catalogue SQL: sync writes, health writes, `sync_run`, catalogue reads, the export query |
| `catalog` | `ExportJob` | Job `export`: writes `catalog.json` and `profiles/<login>.json` |
| `catalog` | `Records` | Plain records: `SeedRepo`, `Repo`, `Comment`, `LinkedPr`, `Claim`, `Issue`, `PullRequest`, `Health` |
| `config` | `AppConfig` | Enables `FirstMergeProperties`; provides a UTC `Clock` bean |
| `config` | `FirstMergeProperties` | Typed `firstmerge.*` settings with defaults (`github`, `sync`, `health`, `auth`) |
| `config` | `ProductionSettings` | Under `prod`, refuses to start on unsafe settings (D31) |
| `github` | `GitHubGraphQlClient` | The only GraphQL client: auth header, retries, back-off, rate-limit floor |
| `github` | `Queries` | GraphQL documents: `RepoIssues`, `RepoPullRequests`, `PriorMerges`, `PullRequest` |
| `github` | `GitHubText` | Removes NUL characters before storing GitHub text |
| `github` | `GitHubException`, `RateLimitLowException` | Failure after retries; budget below the floor |
| `github` | `Sleeper`, `SleeperConfig` | Indirection over `Thread.sleep` so retry tests run instantly |
| `health` | `HealthScorer` | Pure function: PR history to newcomer merge rate, median first reply, score, closed flag |
| `health` | `LivenessController` | `GET /livez` with no database access |
| `limit` | `RateLimits` | The rule list `RULES`, the loadtest-only off switch, and the two filter registrations |
| `limit` | `RateLimiter` | In-memory Bucket4j buckets, LRU-capped at 20,000 |
| `limit` | `RateLimitFilter` | Applies rules of one scope; answers 429 ProblemDetail with `Retry-After` |
| `profile` | `Profile` | Profile record (schema version 1) and `MergedPr` |
| `profile` | `ProfileController` | `GET` and `PUT /api/me/profile` |
| `profile` | `ProfileDao` | Profile switch, owner preview, public profiles for export |
| `sync` | `SyncJob` | Job `sync`: loads opt-outs, marks opted-out repos, runs the sync, sets the exit code |
| `sync` | `SyncService` | One sync run over all seed repos: issues, PRs, prior contributors, health |
| `sync` | `GitHubMapper` | Pure mapping from GraphQL JSON to records; bot and insider detection |
| `sync` \| `ClaimDetector` | Rule-based claim detection (assignee, open PR that closes the issue, or claim phrase within the TTL) |
| `sync` | `SeedRepos` | Reads and validates `data/repos.json` |
| `sync` | `OptOuts` | Parses `data/opt-out.txt` (`owner/name` or `owner/*`) |
| `track` | `TrackController` | `/api/me/prs` endpoints; maps `TrackException` to ProblemDetail |
| `track` | `TrackService` | Tracking rules, manual refresh cooldown, the job's refresh loop |
| `track` | `TrackJob` | Job `track`: refreshes up to 500 stale open PRs |
| `track` | `PrFetcher` | Reads one PR with the app's token; caps text |
| `track` | `PrRef` | Strict parser for `https://github.com/<owner>/<repo>/pull/<n>` |
| `track` | `PrSnapshot` | What GitHub says about a PR now |
| `track` | `TrackedPr` | The response shape, with `Review`, `Comment`, `Explanation`, `Action` |
| `track` | `TrackedPrDao` | `tracked_pr` SQL; joins `review_explanation` at read time |
| `track` | `TrackException` | Refusal with an HTTP status and a fixed, safe message |
| `web` | `CatalogController` | `GET /api/v1/repos` and `GET /api/v1/issues` |
| `web` | `ApiExceptionHandler` | ProblemDetail for every error; fixed 500 message with the request id |
| `web` | `RequestIdFilter` | Server-made request id in MDC, `X-Request-Id` header and 500 message |

---

## 4. Runtime modes: server and jobs

The jar has one web mode and three job modes. A job is chosen with the property `firstmerge.job`. Each job class is a Spring `ApplicationRunner` guarded by `@ConditionalOnProperty(name = "firstmerge.job", havingValue = ...)`, so in web mode none of them exists.

| Mode | Property | Class | Started by | Exit code |
|---|---|---|---|---|
| Web server | (none) | Spring MVC | Render, from `api/Dockerfile` | n/a |
| Sync | `--firstmerge.job=sync` | `sync/SyncJob.java` | `.github/workflows/sync.yml`, every 4 hours (`17 */4 * * *`) or by hand (`workflow_dispatch`). The job runs only when the repository variable `SYNC_ENABLED` is `true` | 0 for `OK` or `PARTIAL`, 1 for `FAILED` (`ExitCodeGenerator`) |
| Track | `--firstmerge.job=track` | `track/TrackJob.java` | Same workflow, after sync, even if the sync step failed (`if: ${{ !cancelled() }}`, `continue-on-error: true`) | Non-zero only on an uncaught exception |
| Export | `--firstmerge.job=export` | `catalog/ExportJob.java` | Same workflow, after track. It has no `if`, so it is skipped when the sync step exited 1. A failed track step does not skip it (`continue-on-error`) | Non-zero when it throws, for example on an empty catalogue |

The workflow starts each job like this:

```bash
java -jar target/firstmerge-api-*.jar --firstmerge.job=sync --spring.main.web-application-type=none
```

`--spring.main.web-application-type=none` means no web server. `SecurityConfig` (marked `@ConditionalOnWebApplication`) does not load. The filter beans (`RequestIdFilter`, the two rate-limit registrations in `RateLimits`) are still created, but with no servlet container they never run. The workflow sets `JAVA_TOOL_OPTIONS: -Xmx512m` for jobs. After the context starts and the runner finishes, `FirstMergeApplication.main` sees `firstmerge.job` and calls `System.exit(SpringApplication.exit(context))`.

Flyway runs at start-up in every mode, so whichever starts first after a merge, Render's new server or the next job, applies new migrations to Neon.

Each job needs these environment variables (names only): `SPRING_DATASOURCE_URL`, `SPRING_DATASOURCE_USERNAME`, `SPRING_DATASOURCE_PASSWORD`; plus `GITHUB_TOKEN` for sync and track; `FIRSTMERGE_REPOS_FILE` and `FIRSTMERGE_OPT_OUT_FILE` for sync; `FIRSTMERGE_EXPORT_DIR` for export. See [LLD-pipelines.md](LLD-pipelines.md) for the full workflow.

To run a job locally from `api/`:

```bash
./mvnw -B -q package -DskipTests
java -jar target/firstmerge-api-*.jar --firstmerge.job=export --spring.main.web-application-type=none
```

The local defaults point at `localhost:5432/firstmerge`, `../data/repos.json`, `../data/opt-out.txt` and `../web/public/data`.

---

## 5. Database

Postgres, schema owned by Flyway. Migrations live in `api/src/main/resources/db/migration/`.

| Migration | Phase | Adds |
|---|---|---|
| `V1__core_schema.sql` | 0 | `repo`, `pr_history`, `repo_health`, `issue`, `brief` |
| `V2__sync_bookkeeping.sql` | 1 | `repo.prs_synced_until`, `repo.active`, `pr_history.author_is_insider`, `repo_health.outside_pr_count`, `repo_health.score`, `issue_repo_idx`, `sync_run`, `prior_contributor` |
| `V3__users_and_sessions.sql` | 4a | `app_user`, `spring_session`, `spring_session_attributes` |
| `V4__tracked_pr.sql` | 4b | `tracked_pr` |
| `V5__review_explanation.sql` | 4c | `review_explanation` |
| `V6__profile_public.sql` | 4d | `app_user.profile_public` |

### ER diagram

```mermaid
erDiagram
    repo ||--o{ pr_history : "has"
    repo ||--o| repo_health : "has"
    repo ||--o{ issue : "has"
    repo ||--o{ prior_contributor : "has"
    issue ||--o| brief : "has"
    app_user ||--o{ tracked_pr : "tracks"
    tracked_pr ||--o{ review_explanation : "explained by"
    spring_session ||--o{ spring_session_attributes : "holds"
    app_user ||..o{ spring_session : "principal_name github id"
    repo ||..o{ tracked_pr : "lower full_name matches repo"

    repo {
        bigint id PK
        text full_name UK
        text_array stack
        text description
        int stars
        text default_branch
        boolean has_contributing
        boolean closed_to_outsiders
        boolean opted_out
        boolean active
        timestamptz last_activity_at
        timestamptz synced_at
        timestamptz prs_synced_until
    }
    pr_history {
        bigint repo_id PK, FK
        int number PK
        text author
        boolean author_is_insider
        timestamptz created_at
        timestamptz merged_at
        timestamptz closed_at
        timestamptz first_maintainer_reply_at
    }
    repo_health {
        bigint repo_id PK, FK
        numeric median_first_reply_h
        numeric newcomer_merge_rate
        int newcomer_pr_count
        int outside_pr_count
        numeric score
        timestamptz computed_at
    }
    issue {
        bigint id PK
        bigint repo_id FK
        int number
        text title
        text body_excerpt
        text_array labels
        text state
        text assignee
        boolean claimed
        text claimed_by
        text claim_evidence
        text difficulty_est
        int comment_count
        timestamptz created_at
        timestamptz updated_at
    }
    brief {
        bigint issue_id PK, FK
        text commit_sha
        jsonb content
        text model
        text prompt_version
        timestamptz created_at
    }
    prior_contributor {
        bigint repo_id PK, FK
        text author PK
        boolean has_prior_merge
        timestamptz checked_at
    }
    sync_run {
        bigserial id PK
        timestamptz started_at
        timestamptz finished_at
        text status
        int repos_ok
        int repos_failed
        int rate_limit_left
        text message
    }
    app_user {
        bigint github_id PK
        text login
        text name
        text avatar_url
        timestamptz created_at
        timestamptz last_login_at
        boolean profile_public
    }
    tracked_pr {
        bigserial id PK
        bigint user_id FK
        text repo
        int number
        text title
        text url
        text state
        boolean draft
        text review_decision
        text checks
        int issue_number
        int additions
        int deletions
        int changed_files
        timestamptz created_at
        timestamptz merged_at
        timestamptz closed_at
        text merged_by
        jsonb reviews
        timestamptz added_at
        timestamptz last_synced_at
    }
    review_explanation {
        bigint tracked_pr_id PK, FK
        text review_url PK
        text content_hash
        text prompt_version
        text status
        int attempts
        jsonb explanation
        timestamptz created_at
    }
    spring_session {
        char primary_id PK
        char session_id UK
        bigint creation_time
        bigint last_access_time
        int max_inactive_interval
        bigint expiry_time
        varchar principal_name
    }
    spring_session_attributes {
        char session_primary_id PK, FK
        varchar attribute_name PK
        bytea attribute_bytes
    }
```

Dotted lines are logical links with no foreign key:

- `spring_session.principal_name` holds `github:<github_id>` (`auth/SessionUser.java`). `UserDao.delete` deletes sessions by that value.
- `tracked_pr.repo` is the `owner/name` text. Queries compare `lower(repo.full_name) = lower(tracked_pr.repo)` to apply opt-outs.

### Tables

| Table | Written by | Read by | Notes |
|---|---|---|---|
| `repo` | Sync (`CatalogDao.upsertRepo`, `markOptedOut`, `deactivateReposNotIn`, `saveHealth` sets `closed_to_outsiders`) | Catalogue API, export, tracking (`TrackService.listedRepo`, `TrackedPrDao` opt-out checks) | `id` is GitHub's `databaseId`. `active` is false when archived or not in the seed list the run used. That list has opted-out repos removed, so an opted-out repo also becomes inactive; it turns active again at its next sync after the opt-out line is removed. `opted_out` comes from `data/opt-out.txt`. `prs_synced_until` is the incremental PR cursor |
| `pr_history` | Sync (`upsertPullRequests`) | `HealthScorer`, prior-contributor check | One row per PR, no bot PRs. `author_is_insider` = GitHub association OWNER, MEMBER or COLLABORATOR. `first_maintainer_reply_at` is set once and kept (`COALESCE` in the upsert) |
| `repo_health` | Sync (`saveHealth`) | Catalogue API, export | One row per repo. `newcomer_pr_count` stores the number of **decided** newcomer PRs in the window (see section 7) |
| `issue` \| Sync (`replaceOpenIssues`) \| Catalogue API, export | Open beginner issues only. Upserted as `OPEN`; issues not seen in a complete fetch become `CLOSED`. `body_excerpt` is the first 600 characters. `claim_evidence` is a comment URL, a PR URL or `assignee` |
| `brief` | Nothing in the current code | Nothing in the current code | Created in V1. Briefs are stored as static JSON on the `data` branch instead (D19) |
| `prior_contributor` | Sync (`savePriorContributors`) | `HealthScorer` (through `CatalogDao.priorContributors`), `CatalogDao.uncheckedOutsideAuthors` | Cache: did this outside author merge a PR in this repo before their first stored PR? Checked once per author and repo |
| `sync_run` | Sync (`startRun`, `finishRun`) | Monitoring by hand | Status `RUNNING`, `OK`, `PARTIAL` or `FAILED`; GraphQL points left |
| `app_user` | Sign-in (`UserDao.upsert`), profile switch | `/api/me`, profiles, export | Public GitHub fields only. `profile_public` defaults to false |
| `spring_session`, `spring_session_attributes` | Spring Session JDBC | Spring Session JDBC | Schema copied unchanged from spring-session-jdbc 4.2.0. `spring.session.jdbc.initialize-schema: never` because Flyway owns them |
| `tracked_pr` | `TrackService` (add, refresh, track job) | Merge screen, profiles, Python review job | `UNIQUE (user_id, repo, number)`. `state` CHECK in `OPEN`, `MERGED`, `CLOSED`. `reviews` is a JSONB array of reviews with text |
| `review_explanation` | Python job only (`ai/src/firstmerge_ai/review/batch.py`) | `TrackedPrDao.withExplanations` | `status` CHECK in `ok`, `failed`; `explanation` is not null exactly when `status = 'ok'` |

### Keys and cascades

| Child | Parent | On delete |
|---|---|---|
| `pr_history.repo_id` | `repo.id` | CASCADE |
| `repo_health.repo_id` | `repo.id` | CASCADE |
| `issue.repo_id` | `repo.id` | CASCADE |
| `brief.issue_id` | `issue.id` | CASCADE |
| `prior_contributor.repo_id` | `repo.id` | CASCADE |
| `tracked_pr.user_id` | `app_user.github_id` | CASCADE |
| `review_explanation.tracked_pr_id` | `tracked_pr.id` | CASCADE |
| `spring_session_attributes.session_primary_id` | `spring_session.primary_id` | CASCADE |

Deleting an `app_user` row therefore removes tracked PRs and their explanations. Sessions have no foreign key and are deleted explicitly (section 11).

### Indexes

| Index | Definition | Used for |
|---|---|---|
| `pr_history_author_idx` | `(repo_id, author, created_at)` | Per-author history and the prior-contributor query |
| `issue_open_idx` | `(state, claimed) WHERE state = 'OPEN'` | Open, unclaimed issue lists |
| `issue_repo_idx` | `(repo_id)` | Issues per repo, close-missing update |
| `app_user_login_idx` | `(lower(login))` | Nothing yet: no query looks a user up by login |
| `spring_session_ix1` | unique `(session_id)` | Session lookup |
| `spring_session_ix2` | `(expiry_time)` | Expired-session cleanup |
| `spring_session_ix3` | `(principal_name)` | Delete all sessions of a user |
| `tracked_pr_open_idx` | `(last_synced_at) WHERE state = 'OPEN'` | The track job's stale-open query |

Plus the primary keys in the ER diagram and these unique constraints: `repo (full_name)`, `issue (repo_id, number)` and `tracked_pr (user_id, repo, number)`. The ER diagram cannot show the two composite ones.

### Flyway rules

- New schema means a new file `V<n>__<name>.sql`. The next number is V7.
- **Never edit a migration that is on `origin/main`.** Flyway checksums applied migrations and refuses to start on a mismatch. A hook in `.claude/hooks/` blocks such edits.
- Migrations are forward-only. Use the `new-migration` skill (`.claude/skills/new-migration`).
- SQL access is explicit through `JdbcClient` with named parameters. No string concatenation of user input (`api/CLAUDE.md`).

---

## 6. GitHub sync

Code: `sync/SyncJob.java`, `sync/SyncService.java`, `sync/GitHubMapper.java`, `sync/SeedRepos.java`, `sync/OptOuts.java`, `github/GitHubGraphQlClient.java`, `github/Queries.java`.

### Inputs

- **Seed list** `data/repos.json`, written by the Python curation tool. `SeedRepos.load()` reads `full_name` and `stack` for each entry. A name that does not match `[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})/[A-Za-z0-9._-]{1,100}` fails the job before any query. A missing file also fails the job.
- **Opt-out list** `data/opt-out.txt` (D28). One `owner/name` or `owner/*` per line. `#` starts a comment. Case is ignored. A missing file means no opt-outs. A malformed line fails the job.

### Run outline

```mermaid
sequenceDiagram
    participant GA as GitHub Actions
    participant Job as SyncJob
    participant Svc as SyncService
    participant GH as GitHub GraphQL
    participant DB as Postgres

    GA->>Job: java -jar --firstmerge.job=sync
    Job->>Job: load opt-out.txt
    Job->>DB: UPDATE repo SET opted_out
    Job->>Job: load repos.json, drop opted-out
    Job->>Svc: syncAll seeds
    Svc->>DB: INSERT sync_run RUNNING
    loop each seed repo
        loop issue pages, max 4
            Svc->>GH: RepoIssues
            GH-->>Svc: repo, issues, rateLimit
            opt first page
                Svc->>DB: upsert repo
            end
        end
        alt archived
            Svc->>DB: close all stored open issues
        else not archived
            Svc->>DB: upsert seen issues, close missing ones if all pages seen
            Svc->>DB: read prs_synced_until
            loop PR pages, max 10, until cutoff
                Svc->>GH: RepoPullRequests
                GH-->>Svc: PRs, rateLimit
            end
            Svc->>DB: upsert pr_history, advance cursor
            Svc->>DB: list unchecked outside authors
            loop 20 authors per query
                Svc->>GH: PriorMerges search
                Svc->>DB: save prior_contributor
            end
            Svc->>DB: read pr_history and prior contributors
            Svc->>DB: save repo_health and closed flag
        end
    end
    opt not stopped by the rate limit
        Svc->>DB: deactivate repos not in seed list
    end
    Svc->>DB: UPDATE sync_run status (finally)
    Job-->>GA: exit 0 or 1
```

### Step by step

1. **Opt-outs first.** `SyncJob.run` loads the opt-out list and calls `CatalogDao.markOptedOut`. It sets `opted_out = true` on matching repos and `false` on all others, so removing a line lists the repo again. This happens before the sync, so a repo is hidden even if the run then fails. Opted-out seeds are filtered out and never fetched.
2. **Start the run.** `CatalogDao.startRun` inserts a `sync_run` row with status `RUNNING`.
3. **Per repo** (`SyncService.syncRepo`):
   1. **Issues.** Query `RepoIssues` with the beginner labels, 50 issues per page, ordered by `UPDATED_AT DESC`, up to `max-issue-pages` (4) pages. The first page's repository fields are mapped and upserted into `repo`.
   2. **Archived repos.** If `isArchived`, the repo was already upserted with `active = false` (from the first page), and all its stored open issues are closed. PR history, the prior-contributor check and health are skipped. The repo still counts as OK.
   3. **Store issues.** `replaceOpenIssues` upserts every issue seen. Only when the last page was reached (no page cap hit) does it close stored open issues that were not seen.
   4. **PR history.** Query `RepoPullRequests`, 50 per page, ordered by `UPDATED_AT DESC`, up to `max-pr-pages` (10). It stops at the first PR whose `updatedAt` is older than the cutoff.
   5. **Prior contributors.** See below.
   6. **Health.** `HealthScorer.score` over all stored PRs for the repo, then `saveHealth` (section 7).
4. **Deactivate dropped repos.** If the run was not stopped by the rate limit, `deactivateReposNotIn` sets `active = false` on repos not in the seed list. `SyncJob` passes the list after opt-outs were filtered out, so opted-out repos are deactivated too.
5. **Close the run.** In a `finally` block, `finishRun` writes status, counts, GraphQL points left and a message. A run is never left at `RUNNING` by an exception (a killed process can still leave one).

### Incremental vs first run

| Case | Cutoff | Cursor after the run |
|---|---|---|
| First run (`prs_synced_until` is null) | now minus `pr-backfill` (365 days) | Advance to the newest `updatedAt` seen, even if the page cap stopped the fetch. The cap only limits backfill depth |
| Incremental, reached the old cursor or the last page | `prs_synced_until` | Advance to the newest `updatedAt` seen |
| Incremental, stopped by the page cap | `prs_synced_until` | Keep the old cursor, so the gap is not silently marked as done. The next run starts again from the newest PR, so it closes the gap only if it can reach the old cursor within `max-pr-pages`. Otherwise the cursor stays where it is until the cap is raised |

The cursor update uses `GREATEST(COALESCE(prs_synced_until, :until), :until)`, so it never moves backwards. The upsert on `(repo_id, number)` makes the run idempotent.

### Prior-contributor check

D6 forbids using `authorAssociation` to decide "newcomer", because it shows the author's status today. The sync computes it from `pr_history`. Because stored history is limited (365 days and page caps), an old contributor could look new. So:

- `CatalogDao.uncheckedOutsideAuthors` lists outside authors with a PR in the health window (90 days) who have no `prior_contributor` row, each with the date of their first stored PR.
- Logins are validated against `[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})`.
- `Queries.priorMerges` builds one query with up to 20 aliases (`a0`..`a19`), each a `search(type: ISSUE, first: 0)` that reads only `issueCount`. The search string is `repo:<repo> is:pr is:merged author:<login> merged:<DATE`, where `DATE` is the `yyyy-MM-dd` of the author's first stored PR (the `<` is literal and means "before").
- `has_prior_merge` is true when `issueCount > 0`. An alias that comes back null is left unchecked for the next run. The others are stored in `prior_contributor`.

The query string is built by concatenation, but only from validated logins, dates and the repo's `nameWithOwner` as GitHub returned it (`GitHubMapper.repo`).

### What is stored from GitHub

| From | Fields kept |
|---|---|
| Repository | `databaseId`, `nameWithOwner`, `description`, `stargazerCount`, `pushedAt` (as `last_activity_at`), `isArchived`, default branch name, whether `CONTRIBUTING.md` exists at the root, `.github/` or `docs/` |
| Issue | `databaseId`, `number`, `title`, first 600 characters of `body`, up to 10 labels, first assignee, comment total, `createdAt`, `updatedAt`, and the claim result |
| Issue comments | The last 15 are read for claim detection and **not stored**, except the URL of the winning claim comment and its author in `claimed_by` |
| Linked PRs | The first 10 that will close the issue are read for claim detection and **not stored**, except the winning PR's URL and its author in `claimed_by` |
| Pull request | `number`, author login, insider flag, `createdAt`, `mergedAt`, `closedAt`, first maintainer reply time. Bot PRs and PRs by deleted accounts are skipped |

**Bots** (`GitHubMapper.isBot`): `__typename` is `Bot`, the login ends with `[bot]`, or the login is one of `dependabot`, `renovate`, `github-actions`, `changeset-bot`, `codecov`, `netlify`, `vercel`.

**First maintainer reply:** the earliest of the first 20 comments and first 20 reviews whose author is human, not the PR author, and has association OWNER, MEMBER or COLLABORATOR.

### NUL cleaning

Postgres rejects the NUL character (`\u0000`) in `text` and `jsonb`. One issue or review containing it failed a whole repo on the first production sync. `github/GitHubText.clean` removes it. `GitHubMapper` passes every free-text field through it (description, title, body, labels, comment text and URLs); logins are stored as GitHub sends them. `PrFetcher` passes every string through it.

### GraphQL client

`github/GitHubGraphQlClient.java` is the only way the API calls GitHub.

- **Transport:** `RestClient` on the JDK `HttpClient`. HTTP/2 for `https://` base URLs; HTTP/1.1 for plain `http://` mocks, because an h2c upgrade breaks many test servers. Connect timeout 10 s, read timeout 30 s.
- **Headers:** `Authorization: Bearer <token>` per request, `Accept: application/vnd.github+json`, `User-Agent: firstmerge-sync`.
- **No token:** `query` throws `GitHubException("GITHUB_TOKEN is not set")` before any call.
- **Every query selects `rateLimit { remaining resetAt }`.** The client records `remaining` (`lastRemaining()`), and throws `RateLimitLowException` if it is below `min-rate-limit-remaining` (200).

Error handling:

| Response | Behaviour |
|---|---|
| 200 with an empty body | `GitHubException("GitHub GraphQL returned an empty body")`, no retry |
| 200 with `errors` of type `RATE_LIMITED` | `RateLimitLowException(0)`: stop the run |
| 200 with `errors` and no `data` | `GitHubException` with the first error type |
| 200 with `errors` and partial `data` | Log a warning with the count and first type; return `data`. Callers check for nulls |
| 403 or 429 with `x-ratelimit-remaining: 0` | Primary limit used up: `RateLimitLowException(0)`, no retry |
| 403 or 429 otherwise | Secondary limit: wait `Retry-After` seconds (clamped to 1–300), or 60 s if absent or not a number, then retry |
| 502, 503, 504 | Retry after `retry-backoff × attempt` (2 s, 4 s) |
| Network error (`RestClientException`) | Retry after `retry-backoff × attempt` |
| Any other status (for example 401) | `GitHubException("GitHub GraphQL returned HTTP <code>")`, no retry |

At most `max-attempts` (3) attempts. The client does not sleep after the last attempt. Error messages contain only the status code or exception class, never the token or a response body.

### Conditional requests (ETag)

`api/CLAUDE.md` mentions conditional requests (ETag) for REST. The current code has **no REST client and sends no ETag or `If-None-Match` header**. Every GitHub read is GraphQL `POST /graphql`, and incremental cost is controlled by the PR cursor and by ordering by `UPDATED_AT`. The OAuth profile read (`GET /user`) is done by Spring Security, not by this client.

### Failure handling in a run

| Event | Effect |
|---|---|
| A repo throws any `RuntimeException` (not found, HTTP error, bad data) | Logged, counted in `repos_failed`, the run continues |
| `RateLimitLowException` | The run stops. `deactivateReposNotIn` is skipped. Status `PARTIAL` |
| All repos fail, no rate-limit stop | Status `FAILED`, exit code 1 |
| Some fail | Status `PARTIAL`, exit code 0 |
| None fail | Status `OK`, exit code 0 |
| Unexpected error outside the per-repo loop | Run closed with status `FAILED` and message `Unexpected error: <class>`, then rethrown, so the process exits non-zero |

D13 and the Phase 1 summary record measured costs: about 4 GraphQL points for a first full sync of a big repo, about 0 for an incremental one, about 20 seconds per repo.

---

## 7. Health scoring

Code: `health/HealthScorer.java` (pure, no I/O). Settings: `firstmerge.health.*`. Decision: D6 and the Phase 1 summary.

### Definitions

- **Outside PR:** `author_is_insider = false` (author was not OWNER, MEMBER or COLLABORATOR when synced).
- **Window:** PRs created in the last `window` (90 days). Older PRs still count as history for "first merge".
- **Decided:** merged or closed.
- **Newcomer PR:** an outside PR whose author is not in `prior_contributor` with `has_prior_merge`, and whose author's first stored merge is not before this PR's `created_at`.

### Metrics

| Metric | Formula | Null when |
|---|---|---|
| Newcomer merge rate | `(newcomerMerged + 1) / (newcomerDecided + 2)` (Laplace smoothing), rounded to 3 places | No decided newcomer PRs |
| Median first reply (hours) | Median over newcomer PRs in the window (decided or not) of hours from `created_at` to the first maintainer reply. With no reply: to `closed_at`, or to now if still open. Rounded to 1 place | No newcomer PRs in the window |
| Speed | `1 / (1 + median / 24)`. A one-day median gives 0.5 | |
| Score (0–100) | `60 × rate + 40 × speed`, rounded to 1 place | Fewer than `min-newcomer-prs` (3) decided newcomer PRs, or rate or median is null |
| Closed to outsiders | `outsideDecided >= closed-to-outsiders-min-decided` (5) and `outsideMerged == 0`, counted over outside PRs in the window | |
| `outside_pr_count` | Outside PRs created in the window, decided or not | |
| `newcomer_pr_count` | Decided newcomer PRs in the window | |

Unanswered PRs count with their waiting time, so a repo that ignores most PRs cannot look fast (Phase 1 review).

### Effects

- `repo_health` gets the numbers. `repo.closed_to_outsiders` gets the flag.
- `/api/v1/repos` and `/api/v1/issues` hide closed repos. The export keeps them, with no issues, so the map can show them dimmed (D14).

### Tiers

The API stores only the score. The labels are computed in the web app (`web/src/lib/health.ts`): `closed` when closed to outsiders, `unscored` when the score is null, `welcoming` at 60 or above, `mixed` at 35 or above, otherwise `cold`. See [LLD-web.md](LLD-web.md).

---

## 8. Claim detection

Code: `sync/ClaimDetector.java`, called from `GitHubMapper.issue` during the sync. Rule-based, version 1 ([D37](../../DECISIONS.md#d37-claim-phrases-from-real-comments)).

An issue is **claimed** when:

1. It has an assignee (the first of up to 3). Evidence is the string `assignee`, and `claimed_by` is the assignee. Or:
2. An open PR in the same repo will close it when merged (GitHub's `closedByPullRequestsReferences`, first 10). Evidence is the PR's URL, and `claimed_by` is its author. Merged PRs, closed PRs, PRs inside forks and PRs that only mention the issue do not count. An open PR counts at any age ([D35](../../DECISIONS.md#d35-an-open-pr-that-closes-an-issue-claims-it)). Or:
3. A comment among the last 15 matches the claim pattern, and:
   - its author is not an insider (OWNER, MEMBER, COLLABORATOR);
   - its author is not a bot and not a deleted account;
   - it was created within `claim-ttl` (21 days) of now.

If several comments match, the most recent wins. Evidence is that comment's URL. Comment claims older than 21 days expire, because abandoned claims are common on beginner issues.

### Phrases

Before matching, quoted lines (`>`) are removed and repeated spaces become one, as Markdown shows them. The pattern is case-insensitive and multiline.

**`THIS`** is `this` or `it`, not followed by `area`, `part`, `section`, `file`, `piece` or `slice`. A comment that takes one part of a checklist issue leaves the rest free.

An **action** is one of: `work on`; `start working on THIS`; `pick (up) THIS`; `tackle`; `take THIS`, `take on` (not `take a look`); `take a stab|shot|crack at THIS`, `take over|care of THIS`; `give THIS a try|go|shot`; `try to fix|fixing|this|it` (not followed by `with`, `on`, `out`, `again`); `fix THIS`; `claim|own|handle|implement|write this`; `contribute to this issue`.

| Form | Example |
|---|---|
| `I'd like\|love to`, `would like\|love to` + action | "I'd like to give it a try" |
| `want to` / `wanna` + action, after `I` or at the start of a sentence | "wanna pick up this issue" |
| `can\|could\|may I (please)` + action | "Can I work on this?" |
| `can\|could I\|you (please)` + `be assigned` or `assign this\|it\|me` | "Could you assign me?" |
| `assign this\|it to me`, `please\|kindly assign me`, a line starting with `assign me` | "Kindly assign me" |
| `I'll`, `I will`, `let me` + action | "I'll take this" |
| `I'm` / `I am` + `working on\|taking\|claiming THIS` | "I'm working on this" |
| `I've` / `I have` + `claimed\|taken\|started (working) on\|been working on` + `THIS` or `a fix` | "I have claimed this issue" |
| `claiming\|taking\|working on\|picking up THIS` at the start of a sentence | "Claiming this." |
| `interested in working on`, `interested in taking\|owning\|claiming\|fixing THIS` | |
| `opened\|raised\|submitted\|created` + a PR or `#n` + `for\|to fix\|to address THIS` | "Opened #12 for this" |
| A line starting with `/assign`, `/take` or `/claim` | "/claim" |

`|` separates alternatives. Curly apostrophes (`’`) are accepted. "I'll take a look" and a bare "try" do not count. Neither do invitations ("if anyone would like to work on this"), questions to others ("@bob, want to pick this up?") and reports about others ("nobody has opened a PR for this").

**Untrusted input:** a comment can have 65,536 characters. The pattern has no `\s*` after `^`, because that took 49 seconds on 65,000 blank lines. A test keeps it under 2 seconds.

**Measured** on 241 held-out comments from issues shown as free: it finds 11 of 25 claims, with 2 wrong ([report](../../evals/results/claims-2026-12-31.md)). Tests: `sync/ClaimDetectorTest.java`.

Claimed issues stay in the database and in `catalog.json` with `claimed: true`, but claimers' logins are never exported (D14). The catalogue API lists only unclaimed issues.

---

## 9. Export job

Code: `catalog/ExportJob.java`, `catalog/CatalogDao.exportCatalog`, `profile/ProfileDao.publicProfiles`. Decisions: D11, D14, D25, D29.

### Files written to `firstmerge.export.dir`

| File | Content |
|---|---|
| `catalog.json` | `{ schemaVersion, generatedAt, repos[] }` |
| `profiles/<login>.json` | One `Profile` per public user with at least one merged tracked PR. File name is the login in lower case |

`catalog.json` shape (`ExportJob.Catalog`, `CatalogDao.ExportRepo`, `CatalogDao.ExportIssue`):

```text
schemaVersion: 1
generatedAt: instant
repos[]: fullName, stack[], description, stars, closedToOutsiders,
         medianFirstReplyHours, newcomerMergeRate, newcomerPrCount, score,
         lastActivityAt,
         issues[]: number, title, labels[], commentCount, claimed, createdAt, updatedAt
```

Rules:

- Repos: `active AND NOT opted_out`, ordered by `full_name`. Closed-to-outsiders repos are included with an empty `issues` list.
- Issues: all `OPEN` issues, unclaimed first, then by `updated_at` descending. Claimed issues are included and flagged. No claimer login, assignee or body is exported.
- `SCHEMA_VERSION = 1` (`ExportJob.SCHEMA_VERSION`). Bump it when the shape changes in a way old clients cannot read; the web app rejects other versions.

### Safety

- **Empty catalogue refused.** If no repo is returned, the job throws `IllegalStateException("Refusing to export an empty catalogue; the last good one stays live")`. The workflow step fails and nothing new is published (D29).
- **Atomic write.** `catalog.json.tmp` is written in the same folder, then moved with `ATOMIC_MOVE` and `REPLACE_EXISTING`. The temp file is deleted on failure. It is a sibling file (not `createTempFile`) so it keeps default permissions.
- **Profiles rebuilt from scratch.** Profiles are written into `profiles.tmp`, then the old `profiles` folder is deleted and the new one moved in. A profile switched off, or a deleted account, disappears with the next export.
- **Safe file names.** A login that does not match `[A-Za-z0-9-]{1,39}` is skipped.

The export does not call GitHub and needs no token.

---

## 10. HTTP endpoints

Everything under `/api/**` returns errors as RFC 9457 `ProblemDetail` (`application/problem+json`). Request and response bodies are JSON. Auth "session" means the `fm_session` cookie. "CSRF" means the `X-XSRF-TOKEN` header must echo the `XSRF-TOKEN` cookie (section 11). Rate-limit rule names refer to section 14.

### Catalogue (anonymous, for scripts)

| Method, path | Auth | Rate rule | Request | Response | Errors |
|---|---|---|---|---|---|
| `GET /api/v1/repos` | none | `catalog` | none | 200: array of `{ fullName, stack[], description, stars, medianFirstReplyHours, newcomerMergeRate, newcomerPrCount, score, openIssues }`. `openIssues` counts open, unclaimed issues only. Only active, not opted-out, not closed repos. Ordered by score (nulls last), then stars | 429 |
| `GET /api/v1/issues` | none | `catalog` | `stack` (optional): one of `Java`, `Spring Boot`, `Python`, `FastAPI`, `TypeScript`, `React`. `limit` (default 50, 1–100) | 200: array of `{ repo, stack[], number, title, labels[], commentCount, createdAt, updatedAt, repoScore, medianFirstReplyHours }`. Open, unclaimed issues from repos that are active, not opted out and not closed to outsiders (any score, including none). Ordered by repo score (nulls last), then `updatedAt` | 400 "Unknown stack. Use one of: ..." or "limit must be between 1 and 100."; 400 for a non-numeric `limit` (Spring's handler); 429 |

The web app never calls these (D11). It reads `catalog.json`.

### Signed-in user

| Method, path | Auth | Rate rule | Request | Response | Errors |
|---|---|---|---|---|---|
| `GET /api/me` | session | `me-read` | none | 200 `{ login, name, avatarUrl }` | 401 "Sign in with GitHub first." |
| `DELETE /api/me` | session + CSRF | `me-write` | none | 204. Clears `fm_signed_in` (Max-Age 0) | 401; 403 "Request refused. Reload the page and try again." |
| `GET /api/me/profile` | session | `me-read` | none | 200 `{ isPublic, profile }` (section 13) | 401; 404 "No profile for this account." |
| `PUT /api/me/profile` | session + CSRF | `me-write` | `{ "isPublic": true }` or `{ "isPublic": false }` (required) | 200 `{ isPublic, profile }` | 400 validation; 401; 403; 404 |
| `GET /api/me/prs` | session | `me-read` | none | 200 array of `TrackedPr`, newest added first | 401 |
| `POST /api/me/prs` | session + CSRF | `track-add` | `{ "url": "https://github.com/o/r/pull/1" }`, not blank, at most 300 characters | 201 `TrackedPr` | See below |
| `POST /api/me/prs/{id}/refresh` | session + CSRF | `track-refresh` | none | 200 `TrackedPr` | 401; 403; 404 "You are not tracking that pull request." or "That pull request is no longer on GitHub."; 502; 503 |
| `DELETE /api/me/prs/{id}` | session + CSRF | `me-write` | none | 204 | 401; 403; 404 "You are not tracking that pull request." |

Every endpoint in this table can also return 429 (section 14).

`POST /api/me/prs` errors. CSRF (403), sign-in (401) and the rate limit (429) are checked before these. Then, in order (`track/TrackService.add`):

| Status | Message | When |
|---|---|---|
| 400 | Spring validation ProblemDetail | `url` blank or longer than 300 |
| 400 | "Paste a pull request link like https://github.com/owner/repo/pull/123." | Not a strict github.com PR link |
| 400 | "FirstMerge tracks pull requests to the repos it lists. This repo is not one of them." | Repo not `active AND NOT opted_out` |
| 409 | "You are tracking 10 pull requests. Stop tracking one to add another." | Already at 10 and this PR is not one of them |
| 503 | "GitHub is busy right now. Try again in an hour." | GraphQL budget below the floor |
| 502 | "GitHub did not answer. Try again in a minute." | Other GitHub failure |
| 404 | "That pull request was not found on GitHub." | PR or repo not found |
| 403 | "You can track only pull requests that you opened." | PR author is not the signed-in login (case-insensitive) |

`TrackedPr` shape (`track/TrackedPr.java`):

```text
id, repo, number, title, url, state, draft, reviewDecision, checks, issueNumber,
additions, deletions, changedFiles, createdAt, mergedAt, closedAt, mergedBy,
lastSyncedAt,
reviews[]: author, state, at, body, url,
           comments[]: path, line, body, url,
           explanation (omitted when absent): summary, actions[]: text, comment
```

`explanation` is a field of each review, next to `comments`. `actions[].comment` is the 1-based number of the inline comment the action comes from.

### Login and logout (Spring Security)

| Method, path | Auth | Rate rule | Behaviour |
|---|---|---|---|
| `GET /oauth2/authorization/github` | none | `login` | Saves the OAuth state in the session, redirects to GitHub's authorize page with no scope |
| `GET /login/oauth2/code/github` | none | `login` | Callback. On success: upsert `app_user`, store `SessionUser`, set `fm_signed_in`, redirect to `<public-url>/`. On failure: redirect to `<public-url>/?login=failed` |
| `POST /api/logout` | CSRF | none (no rule matches) | 204. Invalidates the session, deletes `fm_session`, clears `fm_signed_in` |

### Health

| Method, path | Auth | Rate rule | Behaviour |
|---|---|---|---|
| `GET /livez` | none | none | `{"status":"ok"}`. Never touches the database, so a sleeping Neon never makes Render restart the instance. Used by the Docker `HEALTHCHECK` and Render |
| `GET /actuator/health` | none | none | Actuator health (includes the database) |
| `GET /actuator/health/liveness`, `/actuator/health/readiness` | none | none | Probes (`management.endpoint.health.probes.enabled: true`). Readiness is what `loadtest/run.sh` and the uptime check wait for. It turns UP after startup, which includes Flyway reaching the database, but it does not check the database again afterwards (the default readiness group holds only `readinessState`) |

Only the `health` actuator endpoint is exposed (`management.endpoints.web.exposure.include: health`).

### Error format

- Spring framework errors (type mismatch, validation, `ResponseStatusException`, unknown route) use `ResponseEntityExceptionHandler`, which returns ProblemDetail.
- `CatalogController.BadRequest` becomes 400 with its message.
- `TrackException` becomes a ProblemDetail with its status and fixed message (`TrackController.refused`).
- 401 and 403 from security are ProblemDetails written by `SecurityConfig.problem` for `/api/**`. Other paths get a bare 401.
- 429 is written by `RateLimitFilter.refuse`.
- Anything else becomes 500 with "Something went wrong. Try again later. Reference: <requestId>." and a `requestId` property. The stack trace is logged, never returned.

---

## 11. Auth and sessions

Code: `auth/SecurityConfig.java`, `auth/SessionUser.java`, `auth/UserDao.java`, `auth/MeController.java`. Decision: D22, D28.

### Sign-in flow

```mermaid
sequenceDiagram
    participant B as Browser
    participant V as Vercel rewrite
    participant A as API
    participant G as GitHub
    participant DB as Postgres

    B->>V: GET /oauth2/authorization/github
    V->>A: forward
    A->>DB: save session with OAuth state
    A-->>B: 302 to GitHub authorize, no scope
    B->>G: authorize app
    G-->>B: 302 to public-url /login/oauth2/code/github
    B->>V: GET callback with code and state
    V->>A: forward
    A->>G: POST access_token with code
    G-->>A: access token
    A->>G: GET /user with token
    G-->>A: id, login, name, avatar_url
    Note over A: token used once, never saved
    A->>DB: upsert app_user
    A->>DB: store SessionUser, principal github id
    A-->>B: 302 to public-url, set fm_session and fm_signed_in
```

Details:

- **Client registration** is built by hand (`clientRegistrations`), because Spring's `CommonOAuth2Provider.GITHUB` adds the `read:user` scope. With no scope, GitHub shares only the public profile. `AuthIntegrationTest` asserts the redirect has no `scope`. D22 also records that a real redirect used PKCE; the code does not configure PKCE itself. It comes from Spring Security 7.2's default: `ClientRegistration.ClientSettings.requireProofKey` is `true` unless set otherwise, so `DefaultOAuth2AuthorizationRequestResolver` adds a PKCE challenge for every client. No test in this repo checks it.
- Endpoints: authorize at `firstmerge.auth.web-url` + `/login/oauth/authorize` and token at `firstmerge.auth.web-url` + `/login/oauth/access_token` (default `https://github.com`); user info at `firstmerge.github.base-url` + `/user`. The client authenticates with `CLIENT_SECRET_BASIC`, and `id` is the user-name attribute. The redirect URI is `<public-url>/login/oauth2/code/{registrationId}`, so the callback comes back through the Vercel rewrite.
- If the client id or secret is missing, the API logs a warning and registers the placeholder `not-configured`; sign-in then fails. Under `prod`, `ProductionSettings` refuses to start instead.
- **Token not stored.** `NotStored` replaces Spring's `OAuth2AuthorizedClientRepository` with a no-op. The success handler then replaces Spring's OAuth2 authentication with a `UsernamePasswordAuthenticationToken` holding only `SessionUser` and `ROLE_USER`. `AuthIntegrationTest.signInKeepsOnlyThePublicProfileAndNeverTheToken` checks that the stored session bytes contain neither the token nor the email.
- `toSessionUser` requires a numeric `id` and a non-blank `login`; otherwise it throws.

### Sessions

- Spring Session JDBC in `spring_session` and `spring_session_attributes` (Flyway V3). Sessions survive Render sleeps and restarts.
- Timeout: 30 days (`spring.session.timeout: 30d`).
- Cleanup cron: `0 17 * * * *` (hourly at minute 17), not every minute, so it does not keep Neon awake.
- **Principal name** is `github:<githubId>` (`SessionUser.getName()`). Spring Session indexes `principal_name` by it. Before D28, Spring used `toString()`, which held the whole profile: a long profile broke sign-in (over 100 characters) and a rename hid old sessions from delete. Never change the format without migrating `spring_session.principal_name`.

### Cookies

| Cookie | Set by | Attributes | Purpose |
|---|---|---|---|
| `fm_session` | `sessionCookie` bean (`DefaultCookieSerializer`) | HttpOnly, Secure, SameSite=Lax, Path=/, Max-Age 30 days | Session id |
| `fm_signed_in` | `SecurityConfig.hint` | Readable by JS, Secure, SameSite=Lax, Path=/, value `1`, Max-Age 30 days (0 to clear) | Tells the web app a session may exist. Holds no secret. Without it the app never calls the API |
| `XSRF-TOKEN` | Spring Security CSRF SPA mode | Readable by JS | CSRF token |

Cookies are always `Secure`. Browsers accept Secure cookies on `http://localhost` (Chrome 89+, Firefox 75+), so local dev works with no switch. D22 notes Safari may not.

### Authorization and CSRF

- `/api/me` and `/api/me/**` require authentication. Every other path is open (`anyRequest().permitAll()`).
- CSRF: `csrf(c -> c.spa())`. Every request other than GET, HEAD, TRACE and OPTIONS (here POST, PUT and DELETE) must send `X-XSRF-TOKEN` equal to the `XSRF-TOKEN` cookie. A missing or wrong token gives 403 ProblemDetail "Request refused. Reload the page and try again."
- Anonymous access to `/api/me` or `/api/me/**` gives 401 ProblemDetail "Sign in with GitHub first.", not a redirect. The entry point is registered for all of `/api/**`, but only those paths need a sign-in.
- No CORS configuration exists. `RateLimitIntegrationTest.noOriginIsGrantedCrossOriginAccess` checks that no `Access-Control-Allow-Origin` is returned.
- Spring Security's default headers stay on: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Cache-Control` with `no-store` (tested).

### Logout

`POST /api/logout` with CSRF. Spring's logout invalidates the session, `deleteCookies("fm_session")` expires the session cookie, and a logout handler adds `fm_signed_in` with Max-Age 0. Response 204.

### Delete my data (`DELETE /api/me`)

`MeController.delete`, in this order:

1. `UserDao.delete(githubId)` in one transaction:
   - `DELETE FROM spring_session WHERE principal_name = 'github:<id>'` removes every session of the user on every device (attributes go by cascade);
   - `DELETE FROM app_user WHERE github_id = :id` removes the user; `tracked_pr` and `review_explanation` rows go by cascade.
2. Invalidate the current HTTP session, if any, and clear the security context.
3. Clear `fm_signed_in`. Return 204.

The delete comes first, so a database error leaves the user signed in and able to retry (D28 review). A public profile file disappears with the next export. Encrypted backups keep data for up to 14 days (D29). `AuthIntegrationTest.deleteMyDataRemovesTheAccountEverythingUnderItAndEverySession` covers it, including a second device and another user's session that must survive.

---

## 12. PR tracking

Code: `track/*`. Decisions: D23, D24, D28.

### Rules

- Only a strict link: `^https://github\.com/<owner>/<repo>/pull/<n>` with an optional `/`, `?` or `#` suffix. Owner follows GitHub login rules, repo name is 1–100 of `[A-Za-z0-9._-]` and not `.` or `..`, the number has 1–7 digits and is above 0. Input over 300 characters is refused, and surrounding spaces are trimmed (`PrRef.parse`). This runs before any GitHub call.
- Only listed repos: `repo` row with `active AND NOT opted_out`, matched case-insensitively. The stored repo name is GitHub's spelling.
- Only your own PRs: the PR author must equal the signed-in login, case-insensitive.
- At most 10 per user (`TrackService.MAX_PER_USER`). Re-adding a PR you already track is allowed at the limit and refreshes it.
- GitHub is read with the app's token. The user's token is never involved.

### PrFetcher

`track/PrFetcher.java` runs the `PullRequest` query and builds a `PrSnapshot`:

- PR fields: number, title (capped at 300 characters), url, author, state, draft, `reviewDecision`, checks state from the last commit's `statusCheckRollup`, the first closing issue number, additions, deletions, changed files, created, merged and closed times, `mergedBy`.
- Reviews: the last 20. A review is skipped if its author is missing (deleted account), is the PR author, or has no `submittedAt` (pending draft). Each kept review stores author, state, submitted time, body (capped at 4,000 characters), url, and up to 10 inline comments with path (capped at 300), line, body (capped at 4,000) and url. Capped text ends with `…`.
- All text passes through `GitHubText.clean`.
- Returns empty when the repository or PR is null.

### Refresh

| Path | Trigger | Rules |
|---|---|---|
| Manual | `POST /api/me/prs/{id}/refresh` | Returns the stored copy without a GitHub call if it was synced less than 2 minutes ago (`MIN_REFRESH`), or if its repo is opted out. Otherwise fetches and saves |
| Job | `--firstmerge.job=track` | `TrackedPrDao.staleOpen`: `OPEN` PRs with `last_synced_at` older than 1 hour, not in an opted-out repo, oldest first, at most 500 (`TrackJob.MAX_PER_RUN`). Each is fetched and saved. A 503 (rate limit low) stops the loop. Other refusals are logged and skipped. A skipped PR keeps its old `last_synced_at`, so the next run tries it first again |

Saving is an upsert on `(user_id, repo, number)` that replaces the GitHub fields, including `reviews`, and sets `last_synced_at`. It keeps the original `created_at` and `added_at`. Merged and closed PRs are not refreshed by the job.

### Review storage and explanations

- `tracked_pr.reviews` holds the review array as JSONB, written only by the API.
- `review_explanation` is written only by the Python job (D24). The API never writes it, and never copies explanations into `tracked_pr.reviews`, so the two writers never overwrite each other.
- At read time, `TrackedPrDao.withExplanations` loads `status = 'ok'` rows for the listed PR ids, keyed by `review_url`, and sets `explanation` on the matching review.
- A row whose JSON does not parse is skipped with a warning log. It never fails the request.
- `explanation` is omitted from JSON when null (`@JsonInclude(NON_NULL)`). `Explanation` and `Action` ignore unknown properties.

See [LLD-ai.md](LLD-ai.md) for how explanations are produced.

---

## 13. Profiles

Code: `profile/*`, `catalog/ExportJob.writeProfiles`. Decision: D25.

- **Opt-in.** `app_user.profile_public`, false by default (V6). `PUT /api/me/profile` with `{ "isPublic": ... }` switches it.
- **Owner preview.** `GET /api/me/profile` returns `{ isPublic, profile }`, public or not. 404 if the user row is gone.
- **Visitors never call the API.** The export writes `profiles/<login>.json` for users with `profile_public` and at least one `MERGED` tracked PR. A change takes effect at the next export.
- **Shape** (`Profile`, schema version 1):

```text
schemaVersion, login, name, avatarUrl, firstMergedAt,
merged[]: repo, number, title, url, createdAt, mergedAt,
          additions, deletions, changedFiles, reviews
```

- `merged` lists `MERGED` tracked PRs with a `merged_at`, oldest merge first. `reviews` is `jsonb_array_length(reviews)`, the number of reviews by people other than the author. `firstMergedAt` is the first merge.
- **Never exported:** the GitHub id, open or closed PRs, review text. `ProfileIntegrationTest` checks the file.
- **Verified by construction:** a PR can be tracked only by its author on a listed repo, and the merge state comes from GitHub (D23, D25).

---

## 14. Rate limiting

Code: `limit/RateLimits.java`, `limit/RateLimiter.java`, `limit/RateLimitFilter.java`. Decision: D27.

### Rules (`RateLimits.RULES`)

| Name | Scope | Method | Path | Per key | Global ceiling |
|---|---|---|---|---|---|
| `login` | IP | any | `/oauth2/authorization/**` | 20 per 10 min | 5,000 per 10 min |
| `login` | IP | any | `/login/oauth2/**` | 20 per 10 min | 5,000 per 10 min |
| `catalog` | IP | GET | `/api/v1/**` | 60 per min | 600 per min |
| `track-add` | USER | POST | `/api/me/prs` | 10 per hour | 200 per hour |
| `track-refresh` | USER | POST | `/api/me/prs/{id}/refresh` | 30 per hour | 300 per hour |
| `me-write` | USER | POST | `/api/me/**` | 60 per hour | none |
| `me-write` | USER | PUT | `/api/me/**` | 60 per hour | none |
| `me-write` | USER | DELETE | `/api/me/**` | 60 per hour | none |
| `me-read` | USER | GET | `/api/me/**` | 120 per min | none |

How it works:

- **First match wins** within a scope, so `POST /api/me/prs` counts against `track-add`, not `me-write`. `/api/me/**` also matches `/api/me` itself.
- **Rules with the same name share buckets.** The two `login` rules share one per-IP bucket and one global bucket, and so do the three `me-write` rules. Bucket keys are `<rule name>|<key>` and `<rule name>|*`.
- **HEAD counts as GET**, because Spring MVC answers HEAD with the GET handler.
- **Keys:** IP scope uses `request.getRemoteAddr()`, after the forwarded-header handling (`server.forward-headers-strategy: framework`), so behind Vercel it is the client IP. USER scope uses `u<githubId>` from the `SessionUser` in the security context. A USER rule with no signed-in user takes no token; Spring Security refuses the request instead.
- **Global ceiling:** checked only after the per-key bucket allows the request. It is the backstop when keys are faked.
- **Buckets:** Bucket4j, `capacity` tokens with greedy refill of `capacity` per period. Kept in memory in an access-ordered `LinkedHashMap`, capped at 20,000 entries (`MAX_BUCKETS`); the least recently used bucket is dropped. One instance, so nothing is shared, and a restart forgets the counts.
- **Refusal:** 429 ProblemDetail "Too many requests. Try again in N minute(s).", header `Retry-After` in seconds (at least 1). The log line names only the rule, never the IP or user id.
- **Unlimited:** `/livez`, `/actuator/**`, `POST /api/logout`, and any path that no rule matches.

### Filter order

| Order | Filter | Why |
|---|---|---|
| `HIGHEST_PRECEDENCE + 1` | `RequestIdFilter` | Every request, including refusals, gets an id |
| `-110` | `ipRateLimit` | Before Spring Security (`-100`), because login endpoints are answered inside its chain |
| `-100` | Spring Security | |
| `LOWEST_PRECEDENCE - 100` | `userRateLimit` | After security, so the user is known |

### The loadtest-only switch

`firstmerge.rate-limits.enabled` (default `true`) exists only for the load test's capacity run (D30). `RateLimits.limiter` throws `IllegalStateException("firstmerge.rate-limits.enabled=false is allowed only with the loadtest profile")` unless the `loadtest` profile is active. When allowed, it logs a warning and uses no rules. `loadtest/run.sh` starts the image with `SPRING_PROFILES_ACTIVE=prod,loadtest`. Never set either anywhere else.

---

## 15. Cross-cutting concerns

### Request ids and logging

- `web/RequestIdFilter.java` makes a 12-hex-character id (6 bytes from `ThreadLocalRandom`) for every request. It puts it in the MDC as `requestId`, sets the `X-Request-Id` response header, and keeps the same id for the container's error dispatch (stored in a request attribute).
- The id is never taken from the client. A client-chosen id could collide on purpose or point a report at someone else's log lines (D29 review).
- A 500 response includes the id in its message and as a `requestId` property.
- In production (`application-prod.yaml`), logs are Spring Boot's built-in structured ECS JSON, one object per line, with `service.name: firstmerge-api` and `service.environment: production`. MDC fields become fields of each line. Actions jobs keep plain text.

**Never logged** (`api/CLAUDE.md`, D29): tokens, emails, IPs, request bodies, GitHub response bodies. Log a rule name or a count instead. Examples in code: the rate-limit log names only the rule; `MeController.delete` logs "Deleted an account and its data" with no id; GitHub errors log only status codes and exception classes.

### Error handling

See section 10, "Error format". Controllers throw typed exceptions with fixed, safe messages. `ApiExceptionHandler.unexpected` logs the stack trace and returns a fixed 500.

### `ProductionSettings` (D31)

`config/ProductionSettings.java` is a bean only under the `prod` profile. Its constructor collects problems and throws `IllegalStateException("Production settings are incomplete: ...")` if any:

| Check | Message |
|---|---|
| `spring.datasource.url` blank, or any host is local | "SPRING_DATASOURCE_URL must point at the production database" |
| `firstmerge.auth.public-url` local or not `https://` (skipped under `loadtest`) | "FIRSTMERGE_PUBLIC_URL must be the site's https address" |
| OAuth client id or secret blank (skipped under `loadtest`) | "GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET are required" |

"Local" means: no host at all (pgjdbc then means localhost), an empty host, `localhost`, any `127.*`, `0.0.0.0`, `::1` or `[::1]`. Multi-host JDBC URLs (`//a:1,b:2/db`) are checked host by host, and user info before `@` is ignored. Tests: `config/ProductionSettingsTest.java`.

`GITHUB_TOKEN` is not checked. Without it, sync and PR tracking fail at the first GitHub call.

### Configuration properties

Names and defaults only. Secrets come from the environment and are never written in files.

| Property | Env var | Default | Purpose |
|---|---|---|---|
| `firstmerge.job` | | unset | `sync`, `track` or `export` selects a job; unset means web server |
| `firstmerge.github.base-url` | | `https://api.github.com` | GraphQL and OAuth user-info base |
| `firstmerge.github.token` | `GITHUB_TOKEN` | empty | App token for GraphQL reads |
| `firstmerge.github.connect-timeout` | | `10s` | HTTP connect timeout |
| `firstmerge.github.read-timeout` | | `30s` | HTTP read timeout |
| `firstmerge.github.max-attempts` | | `3` | Attempts per GraphQL call |
| `firstmerge.github.retry-backoff` | | `2s` | Back-off unit, multiplied by attempt |
| `firstmerge.github.min-rate-limit-remaining` | | `200` | Floor of GraphQL points; below it the run stops |
| `firstmerge.sync.repos-file` | `FIRSTMERGE_REPOS_FILE` | `../data/repos.json` | Seed list |
| `firstmerge.sync.opt-out-file` | `FIRSTMERGE_OPT_OUT_FILE` | `../data/opt-out.txt` | Maintainer opt-outs |
| `firstmerge.sync.beginner-labels` | | `good first issue`, `help wanted`, `beginner`, `easy`, `first-timers-only` | Issue labels fetched |
| `firstmerge.sync.pr-backfill` | | `365d` | First-run PR history depth |
| `firstmerge.sync.max-pr-pages` | | `10` | PR pages of 50 per repo per run |
| `firstmerge.sync.max-issue-pages` | | `4` | Issue pages of 50 per repo per run |
| `firstmerge.sync.claim-ttl` | | `21d` | Claim comment expiry |
| `firstmerge.health.window` | | `90d` | Health window |
| `firstmerge.health.min-newcomer-prs` | | `3` | Decided newcomer PRs needed for a score |
| `firstmerge.health.closed-to-outsiders-min-decided` | | `5` | Decided outside PRs needed to call a repo closed |
| `firstmerge.auth.public-url` | `FIRSTMERGE_PUBLIC_URL` | `http://localhost:5173` | Web app origin; login redirects |
| `firstmerge.auth.client-id` | `GITHUB_CLIENT_ID` | empty | OAuth App id |
| `firstmerge.auth.client-secret` | `GITHUB_CLIENT_SECRET` | empty | OAuth App secret |
| `firstmerge.auth.web-url` | | `https://github.com` | Authorize and token pages; overridden in tests |
| `firstmerge.export.dir` | `FIRSTMERGE_EXPORT_DIR` | `../web/public/data` | Export output folder |
| `firstmerge.rate-limits.enabled` | | `true` | Off only with the `loadtest` profile |
| `spring.datasource.url` | `SPRING_DATASOURCE_URL` | `jdbc:postgresql://localhost:5432/firstmerge` | Database |
| `spring.datasource.username` | `SPRING_DATASOURCE_USERNAME` | local default | Database user |
| `spring.datasource.password` | `SPRING_DATASOURCE_PASSWORD` | local default | Database password |
| `spring.datasource.hikari.maximum-pool-size` | `DB_POOL_SIZE` | `5` | Connection pool size |
| `server.port` | `PORT` | `8080` | HTTP port |

Other fixed settings in `application.yaml`: `reWriteBatchedInserts: true` (one round trip per batch to remote Neon), `server.shutdown: graceful`, `server.forward-headers-strategy: framework` (trust `X-Forwarded-*` behind Vercel), session timeout 30 days and hourly cleanup.

---

## 16. Testing

Run from `api/` with Docker running:

```bash
./mvnw -B verify                              # all tests
./mvnw -B -Dtest='TrackIntegrationTest' test  # one class
```

### Infrastructure

- `TestcontainersConfig` provides one `postgres:16-alpine` container through `@ServiceConnection`, a fixed `Clock` at `2026-12-23T00:00:00Z`, and a no-op `Sleeper` so retries are instant. Integration tests `@Import` it.
- WireMock (`WireMockExtension`, dynamic port) stands in for GitHub. Tests point `firstmerge.github.base-url` at it with `@DynamicPropertySource`; `AuthIntegrationTest` also points `firstmerge.auth.web-url` at it. `GitHubGraphQlClientTest` builds the client directly, without Spring. Sync stubs match on the operation name inside the query text, which is why `Queries` keeps names stable.
- MockMvc for HTTP. `AuthIntegrationTest`, `TrackIntegrationTest` and `RateLimitIntegrationTest` call `RateLimiter.clear()` before each test.

### Test classes

| Class | Covers |
|---|---|
| `FirstMergeApplicationTests` | Context starts; migrations create the core tables |
| `github/GitHubGraphQlClientTest` | Bearer token and rate-limit recording; retries on 5xx; no retry on 401 and no token in the message; low budget; errors without data; primary and `RATE_LIMITED` limits stop without retry; no sleep after the last attempt; refusal without a token |
| `sync/SyncIntegrationTest` | Full sync against WireMock: issues, claims, history, health, served by `/api/v1`; disappearing issues closed; dropped repos hidden; cursor rules on page caps; low budget gives `PARTIAL`; one failing repo isolated; archived repos hidden; ProblemDetail for bad parameters; export content with claimed issues flagged; opt-out list hides and restores repos; missing repo counted as failed |
| `sync/GitHubMapperTest` | Which linked PRs claim an issue: open in the same repo, not merged, closed or in a fork |
| `sync/ClaimDetectorTest` | Assignee; open PR; claim phrases; ordinary comments that must not claim; expiry; insiders and bots ignored; latest claimant wins |
| `sync/OptOutsTest` | Repos, owners, comments, case; filtering; malformed line fails; missing file |
| `health/HealthScorerTest` | Merge rate and reply time; too few PRs gives no score; closed to outsiders; window; open PRs; prior contributors; unanswered PRs |
| `health/LivenessControllerTest` | `/livez` answers without the database |
| `auth/AuthIntegrationTest` | 401 ProblemDetail; full sign-in against fake GitHub; no token or email in session bytes; 30-day session; logout needs CSRF; long profile signs in and principal is `github:4242`; delete my data across devices; forged state redirects with an error |
| `track/TrackIntegrationTest` | Own PR with reviews; refused links; sign-in and CSRF required; cap of 10; refresh throttle and stop; opted-out repos not fetched; track job refreshes stale PRs and stops on low budget; explanations joined into reviews |
| `profile/ProfileIntegrationTest` | Owner preview and publish; switch needs sign-in, CSRF and a value; export writes only public profiles with a merge and drops switched-off ones |
| `limit/RateLimiterTest` | Per-key buckets; global ceiling; first matching rule; bucket cap; loadtest-only switch; production rules route adding a PR to its own limit |
| `limit/RateLimitIntegrationTest` | 11th PR in an hour refused for that user only; catalogue per IP; HEAD counts as GET; login limited before Spring Security; health never limited; no CORS; security headers |
| `config/ProductionSettingsTest` | Complete settings pass; local defaults refused; missing database and plain http; every local database form; loadtest needs only a database |
| `web/RequestIdFilterTest` | Id in MDC and header; never from the client; same id on error dispatch; 500 message names the id |

The full suite runs in CI and in the `firstmerge:verify` skill.

---

## 17. How to extend

### Add an endpoint

1. Put the controller in the package that owns the feature. Use explicit SQL in a DAO with `JdbcClient` and named parameters.
2. **Auth.** Anything per user goes under `/api/me/**`, which `SecurityConfig` already protects. Writes need no extra code for CSRF; the SPA mode applies to all POST, PUT and DELETE.
3. **Rate limit.** Add a `Rule` to `RateLimits.RULES`. Signed-in endpoints use `USER` scope; anonymous ones use `IP` with a global ceiling. Anything that spends the app's GitHub token also needs a global ceiling. Put a specific rule before a broader one, because the first match wins. Add a case to `RateLimiterTest` or `RateLimitIntegrationTest`.
4. **Errors.** Throw an exception with a fixed, safe message and map it to `ProblemDetail` (see `TrackException` and `TrackController.refused`, or add a handler to `ApiExceptionHandler`). Never put input, ids or GitHub text into the message.
5. **Delete my data.** If the endpoint stores user data in a new table, give it `REFERENCES app_user (github_id) ON DELETE CASCADE` (or a child of a table that has it), or add an explicit delete in `UserDao.delete`. Add a line to `AuthIntegrationTest.deleteMyDataRemovesTheAccountEverythingUnderItAndEverySession`.
6. **Opt-out.** Any query over catalogue repos or tracked PRs keeps `NOT opted_out`.
7. **Logs.** No tokens, emails, IPs or bodies.
8. **Memory.** If it adds a dependency or a heavy query, rerun `loadtest/run.sh` and commit the result.
9. Consider whether the endpoint is needed at all. Anonymous reads belong in the export (D11).

### Add a migration

1. Use the `new-migration` skill.
2. Create `api/src/main/resources/db/migration/V7__<name>.sql` (next free number). Forward-only. Never edit V1–V6.
3. Add indexes for the queries that will use it. New user data: `ON DELETE CASCADE` from `app_user`.
4. Add or extend a Testcontainers test. Run `./mvnw -B verify`.
5. Update the ER diagram and tables in this document.

### Add a production setting check

1. Add the property to `FirstMergeProperties` (or read it with `@Value`) with a safe local default.
2. If production must never fall back to that default, add a check to `ProductionSettings.problems` with a message that names the environment variable. Decide whether the `loadtest` profile needs it.
3. Add cases to `ProductionSettingsTest`.
4. Add the variable to `render.yaml` with `sync: false` if it is a secret, and to [../DEPLOY.md](../DEPLOY.md).

### Add a job

1. Create a `@Component` `ApplicationRunner` with `@ConditionalOnProperty(name = "firstmerge.job", havingValue = "<name>")`. A job that returns normally exits 0, and one that throws exits non-zero. Implement `ExitCodeGenerator` only to exit non-zero without throwing, as `SyncJob` does for `FAILED`.
2. Add a step to the workflow with `--firstmerge.job=<name> --spring.main.web-application-type=none`, with only the secrets that step needs.

---

## 18. System design concepts in this document

A learning aid. Each concept links to the shared guide, [../LEARNING.md](../LEARNING.md), which explains it from the basics.

| Concept | Where it shows up here | Why it matters |
|---|---|---|
| [C3. Relational databases, schemas and migrations](../LEARNING.md#c3-relational-databases-schemas-and-migrations) | Flyway V1–V6, forward-only, checksums; explicit SQL with `JdbcClient` (section 5) | The schema changes safely and the same way on every database. |
| [C4. REST APIs and error contracts](../LEARNING.md#c4-rest-apis-and-error-contracts) | `/api/v1` and `/api/me/**`; every error is an RFC 9457 ProblemDetail with a fixed message (section 10) | Clients get one predictable error shape and no internal details. |
| [C5. Authentication, authorization and OAuth](../LEARNING.md#c5-authentication-authorization-and-oauth) | GitHub OAuth with no scope; token used once and never stored; only `/api/me/**` needs a sign-in (section 11) | Proves who the user is while holding the least possible secret. |
| [C6. Cookies and sessions](../LEARNING.md#c6-cookies-and-sessions) | `fm_session` (HttpOnly, Secure, SameSite=Lax), Spring Session JDBC, `github:<id>` principal (section 11) | Sessions survive restarts and can all be found and deleted per user. |
| [C8. Configuration and secrets](../LEARNING.md#c8-configuration-and-secrets) | `firstmerge.*` properties with safe local defaults; secrets from the environment; `ProductionSettings` (section 15) | A missing secret fails the deploy loudly instead of running wrong. |
| [C9. Separating the read path from the write path](../LEARNING.md#c9-separating-the-read-path-from-the-write-path) | Anonymous reads use the exported `catalog.json`; the API serves only signed-in writes and reads (sections 1 and 9) | The sleeping free-tier server is never on the busiest path. |
| [C10. Precomputation and materialized views](../LEARNING.md#c10-precomputation-and-materialized-views) | Health scores stored in `repo_health`; the export job writes the catalogue and profiles ahead of time (sections 7 and 9) | Expensive work happens once per run, not once per visitor. |
| [C11. Batch jobs and scheduling](../LEARNING.md#c11-batch-jobs-and-scheduling) | The same jar runs `sync`, `track` and `export` jobs from the Actions cron (section 4) | Scheduled work costs no server hours and exits cleanly with a code. |
| [C12. Idempotency and upserts](../LEARNING.md#c12-idempotency-and-upserts) | `ON CONFLICT` upserts for repos, issues, PRs, health, users and tracked PRs (sections 5, 6, 12) | Rerunning a job or retrying a request stores the same rows. |
| [C13. Pagination and cursors](../LEARNING.md#c13-pagination-and-cursors) | GraphQL `endCursor` paging with page caps; `prs_synced_until` cursor that never moves back (section 6) | Large lists are read in bounded steps. A page cap can leave older items unread (section 6). |
| [C14. Rate limiting with token buckets](../LEARNING.md#c14-rate-limiting-with-token-buckets) | Bucket4j rules per IP or user, plus global ceilings; 429 with `Retry-After` (section 14) | One client cannot exhaust the server or the shared GitHub token. |
| [C15. Timeouts, retries and backoff](../LEARNING.md#c15-timeouts-retries-and-backoff) | 10 s connect and 30 s read timeouts, 3 attempts, linear backoff, `Retry-After` on secondary limits (section 6) | Short outages heal on their own and hung calls cannot block a job. |
| [C16. Validating data at trust boundaries](../LEARNING.md#c16-validating-data-at-trust-boundaries) | `PrRef` strict link parser, seed and opt-out name patterns, login checks before query building, Bean Validation (sections 6 and 12) | Untrusted input is rejected before it reaches GitHub or SQL. |
| [C17. Data contracts and schema versioning](../LEARNING.md#c17-data-contracts-and-schema-versioning) | `schemaVersion: 1` in `catalog.json` and profiles; the web app rejects other versions (sections 9 and 13) | Producer and consumer can change apart without silent breakage. |
| [C18. Atomic writes](../LEARNING.md#c18-atomic-writes) | `catalog.json.tmp` moved with `ATOMIC_MOVE`; profiles folder rebuilt and swapped; `@Transactional` deletes (sections 9 and 11) | Readers never see a half-written file or a half-deleted account. |
| [C19. Web security: XSS, CSRF and CSP](../LEARNING.md#c19-web-security-xss-csrf-and-csp) | CSRF SPA mode with `XSRF-TOKEN`; no CORS; default security headers (section 11) | Another site cannot act as the signed-in user. |
| [C20. Deleting data: cascades and retention](../LEARNING.md#c20-deleting-data-cascades-and-retention) | `ON DELETE CASCADE` keys; `DELETE /api/me` removes sessions then the user (sections 5 and 11) | "Delete my data" really removes everything under the user. |
| [C21. Health checks: liveness and readiness](../LEARNING.md#c21-health-checks-liveness-and-readiness) | `/livez` never touches the database. `/actuator/health/readiness` reports the app's readiness state only: Spring Boot's default readiness group does not include the database, and `application.yaml` does not add it (section 10) | A sleeping database never makes the platform restart a healthy server. |
| [C22. Logging and correlation ids](../LEARNING.md#c22-logging-and-correlation-ids) | `RequestIdFilter` id in MDC, `X-Request-Id` and the 500 message; ECS JSON logs with no personal data (section 15) | A user's error report maps to one log line. |
| [C23. Designing for cost and free-tier limits](../LEARNING.md#c23-designing-for-cost-and-free-tier-limits) | JVM flags for 512 MB and 0.1 CPU; hourly session cleanup so Neon can sleep (sections 2 and 11) | The whole API runs at zero cost. |
| [C24. Cold starts and scale to zero](../LEARNING.md#c24-cold-starts-and-scale-to-zero) | `fm_signed_in` hint cookie so anonymous visitors never wake the API; C1-only JIT for faster start (sections 1 and 2) | Visitors are not made to wait for a sleeping server. |
| [C25. Graceful degradation and fallbacks](../LEARNING.md#c25-graceful-degradation-and-fallbacks) | Partial GraphQL data accepted; one failing repo does not stop a sync; empty export refused so the last good file stays; bad explanation rows skipped (sections 6, 9, 12) | One fault shrinks the result instead of breaking it. |
| [C26. Incremental sync and change detection](../LEARNING.md#c26-incremental-sync-and-change-detection) | PRs ordered by `UPDATED_AT` and fetched only back to the cursor; prior contributors checked once (section 6) | Each run costs a few points instead of a full re-read. |
| [C27. Eventual consistency and freshness](../LEARNING.md#c27-eventual-consistency-and-freshness) | Profile switches and deletions show on the site only after the next export (sections 9 and 13) | The design accepts a short delay in exchange for a static read path. |
| [C28. Pipelines as a chain of jobs](../LEARNING.md#c28-pipelines-as-a-chain-of-jobs) | `sync` then `track` then `export` in one workflow, with step conditions (section 4) | Each stage has one job and a clear rule for when the next one runs. |
| [C30. Defense in depth](../LEARNING.md#c30-defense-in-depth) | Per-key buckets plus global ceilings; `ProductionSettings`; loadtest switch refused outside its profile (sections 14 and 15) | A single mistake or spoofed key does not open the system. |
| [C35. Quotas, budgets and provider chains](../LEARNING.md#c35-quotas-budgets-and-provider-chains) | GraphQL `rateLimit` read on every call; the run stops below 200 points (section 6) | The shared GitHub budget is never spent to zero. |
| [C36. Capacity planning and load testing](../LEARNING.md#c36-capacity-planning-and-load-testing) | `loadtest/run.sh` against the real image under 0.1 CPU and 512 MB (section 2) | Limits are measured, not guessed. |
| [C38. Privacy by design](../LEARNING.md#c38-privacy-by-design) | No user token stored, public profile only, opt-in profiles, no claimer logins exported, no IPs or emails in logs (sections 9, 11, 13, 15) | The API holds as little personal data as the product needs. |
| [C39. Scaling past one instance](../LEARNING.md#c39-scaling-past-one-instance) | Rate-limit buckets live in one process's memory; sessions already live in Postgres (sections 11 and 14) | Shows what would have to move to a shared store before adding a second instance. |

---

## 19. Known gaps and oddities

These are behaviours in the current code that a new owner should know. None is fixed here.

- **No ETag or REST client.** `api/CLAUDE.md` asks for conditional requests (ETag) for REST, but the API has no REST GitHub client; all reads are GraphQL (section 6).
- **`POST /api/logout` has no rate-limit rule.** `api/CLAUDE.md` says every new endpoint gets one. Logout matches none.
- **`brief` table and `issue.difficulty_est` are unused.** No code in `api/` or `ai/` reads or writes them. Briefs live on the `data` branch (D19). `app_user_login_idx` is also unused.
- **`repo_health.newcomer_pr_count` counts only decided newcomer PRs** in the window, not all newcomer PRs. The web app's "fewer than 3 newcomer PRs" hint matches that meaning.
- **The track job's 1-hour staleness** (`Duration.ofHours(1)` in `TrackService.refreshOpen`) is hard-coded, as are `MAX_PER_USER`, `MIN_REFRESH` and `MAX_PER_RUN`. They are not configuration properties.
- **Tracked PRs in inactive repos** (dropped from `repos.json` but not opted out) are still refreshed by the job. Only opt-out stops refreshes.
- **A killed sync process** leaves its `sync_run` row at `RUNNING`; the `finally` block covers exceptions only.
- **`AuthIntegrationTest.theCatalogueStaysOpen`** only calls `/livez`, not a catalogue endpoint.
- **A repo with more PR updates than one run can read gets stuck.** If more than `max-pr-pages` × 50 PRs (500 by default) were updated since the cursor, each run rereads the newest ones and never reaches the older ones (section 6). The comment in `SyncService` says they are fetched next time, which is not what happens.
- **Claim detection has no eval.** The `evals` skill mentions one, but no dataset or result exists.
- **GitHub retries also run inside web requests.** Adding or refreshing a tracked PR uses the same client as the jobs. On a secondary rate limit it sleeps 60 s (up to 300 s with `Retry-After`) between attempts, up to twice. That can exceed the 120 s Vercel waits for a response (D31).
- **Repo renames are not handled.** If GitHub's name differs from `repos.json`, even in case, a complete sync updates the repo and then deactivates it. Refreshing a tracked PR in a renamed repo creates a second row and leaves the old one stale. Update `repos.json` after a rename.
