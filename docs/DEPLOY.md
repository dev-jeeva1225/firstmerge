# Deploy (Phase 6)

How FirstMerge goes live on free plans, with no card and no subscription. Why it is built this way: DECISIONS D31.

```mermaid
flowchart LR
  subgraph Actions["GitHub Actions (cron)"]
    S[Sync every 4 h] --> B[Briefs] --> D[Deploy]
    R[Reviews]
    K[Backup nightly]
    U[Uptime daily]
  end
  S -- catalogue + profiles artifact --> D
  B -- briefs --> DB[(data branch)] --> D
  D -- vercel deploy --> V[Vercel: site + static JSON]
  S & R & K --> N[(Neon Postgres)]
  V -- "/api, /oauth2, /login/oauth2 rewrite" --> API[Render: Spring Boot API]
  API --> N
  Visitor((Visitor)) --> V
```

Visitors read only static files from Vercel. Only signed-in actions reach Render, through the same origin.

## What you set up (once)

Never paste a key or password into a chat. Enter each secret in the service's dashboard, or in your own terminal with `gh secret set NAME` (it asks for the value and hides it).

### 1. Neon (database)

1. Create a project `firstmerge`, Postgres 17, region **AWS Asia Pacific (Singapore)**, next to Render's region in `render.yaml`. Keep it separate from Prahari's.
2. From the connection details, take the host, the database name, the user and the password.
3. Add three repository secrets:
   - `NEON_JDBC_URL`: `jdbc:postgresql://<host>/<database>?sslmode=require`. No user or password in the URL.
   - `NEON_USERNAME`
   - `NEON_PASSWORD`

### 2. GitHub token for the jobs and the API

Create a fine-grained personal access token with **public repositories, read-only**, and no other permission. Save it as the repository secret `FIRSTMERGE_GH_TOKEN`. Render needs the same value (step 4).

### 3. GitHub OAuth App (production sign-in)

Settings → Developer settings → OAuth Apps → New:

- Homepage URL: `https://firstmerge-one.vercel.app`
- Callback URL: `https://firstmerge-one.vercel.app/login/oauth2/code/github`

Keep the client id and secret for Render only. They are not GitHub secrets.

### 4. Render (API)

1. New → **Blueprint** → pick this repository. Render reads `render.yaml` and creates `firstmerge-api` on the free plan.
   - `SPRING_DATASOURCE_URL` (like the `NEON_JDBC_URL` secret) must start exactly with `jdbc:postgresql://` and have no spaces. A plain `postgresql://` string fails at start with `'url' must start with "jdbc"`.
2. Fill in the values it asks for:

   | Key | Value |
   |---|---|
   | `SPRING_DATASOURCE_URL` | the same JDBC URL as `NEON_JDBC_URL` |
   | `SPRING_DATASOURCE_USERNAME`, `SPRING_DATASOURCE_PASSWORD` | Neon's user and password |
   | `FIRSTMERGE_PUBLIC_URL` | `https://firstmerge-one.vercel.app` |
   | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | from step 3 |
   | `GITHUB_TOKEN` | the token from step 2 |

3. Wait for the first deploy. Then `https://<service>.onrender.com/livez` answers `{"status":"ok"}`.
   - The server refuses to start with a missing or localhost setting, and the log names it.
   - The first start also creates the tables (Flyway).

### 5. Vercel (site)

1. Create the project at https://vercel.com/new by importing this repository, with Root Directory `web`. Then, in the project's Settings:
   - **Git → Disconnect.** Only the Deploy workflow publishes, with the real data. A build straight from Git has only the sample data and an unfilled API address.
   - **Build and Deployment → Root Directory:** make it empty. The workflow already runs inside `web/`; otherwise the CLI looks for `web/web`.
   - Copy the **Project ID** (Settings → General) and the **Team ID** (team Settings → General).
2. Create a token: Account Settings → Tokens, scoped to your Hobby team, with an expiry.
3. Add three repository secrets: `VERCEL_TOKEN`, `VERCEL_ORG_ID` (the Team ID) and `VERCEL_PROJECT_ID` (the Project ID).
4. In the project, check that Settings → Deployment Protection is **Standard Protection**.
   - The Deploy workflow deletes older deployments, since each holds a copy of the public profiles.
   - Vercel may keep deleted deployments internally for a while; that is outside our control.
5. The project's domain is `firstmerge-one.vercel.app` (`firstmerge.vercel.app` belongs to someone else). A different domain means changing it here, in the OAuth App, in Render's `FIRSTMERGE_PUBLIC_URL`, in `SITE_URL`, and in the Open Graph tags in `web/index.html`.

### 6. The rest

| Name | Kind | Value |
|---|---|---|
| `GROQ_API_KEY`, `GEMINI_API_KEY` | secret | free LLM keys for briefs and review explanations |
| `GITHUB_MODELS_TOKEN` | secret | optional third LLM provider |
| `BACKUP_PASSPHRASE` | secret | `openssl rand -base64 32`, also kept in your password manager (RUNBOOK) |
| `API_ORIGIN` | variable | the Render host, such as `firstmerge-api.onrender.com` |
| `API_URL` | variable | `https://` plus that host |
| `SITE_URL` | variable | `https://firstmerge-one.vercel.app` |

### 7. Protect the data branch

The `data` branch feeds the live site. The Briefs job only adds commits to it with a plain push. Settings → Rules → Rulesets → New branch ruleset:
- name `data`, enforcement **Active**, target branch pattern `data`;
- turn on **Restrict deletions** and **Block force pushes**. Together they keep the branch and its history safe, and the job's normal push still works;
- turn on **Restrict updates** only if **GitHub Actions** can be added to the bypass list (personal repositories may not offer it). Without that bypass, the Briefs job could no longer push.

## Turning it on

Set each repository variable to `true`, in this order, and wait for each check.

1. `SYNC_ENABLED`, then run Sync by hand (Actions → Sync → Run workflow). The first run takes about 2 hours for 315 repos; later runs take 30–40 minutes.
2. `BRIEFS_ENABLED`. Briefs then runs after each sync.
3. `DEPLOY_ENABLED`, then run Deploy by hand. It ends by checking the live site.
4. `REVIEWS_ENABLED`, `BACKUP_ENABLED`, `UPTIME_ENABLED`. The privacy page says there are no backups yet: when you turn on `BACKUP_ENABLED`, change it to say that backups are nightly, encrypted and deleted after 14 days (`web/src/screens/PrivacyScreen.tsx`).

Optional: `PG_VERSION` (default `17`) sets the `pg_dump` major version the Backup job uses. It must match the Neon project's Postgres version.

## Checks after the first deploy

- **Headers:** `curl -sI https://firstmerge-one.vercel.app` shows the CSP from `web/vercel.json`.
- **Sign-in:**
  - It works and comes back to the site.
  - Tracking a PR works.
  - Delete my data signs you out and removes the account.
- **An old deployment URL is not public:** open one from the project's Deployments list in a private window. You should get Vercel's login, or nothing at all, since the Deploy workflow removes older deployments.
- **Cold start:** after at least 30 minutes with no traffic, from your terminal:
  ```bash
  cd ai && uv run python -m firstmerge_ai.ops.coldstart --api https://<service>.onrender.com \
      --idle-minutes 30 --out ../loadtest/results/coldstart.jsonl
  ```
  Do it three times, at different hours, then commit the file. `--summary` prints the table for the README. Never put this on a schedule: it is a measurement, not a keep-alive.
