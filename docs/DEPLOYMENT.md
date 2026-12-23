# Deployment (all free, no card)

Status: the sync job is ready. Web, API and AI service deployments arrive in later phases.

## 1. Database: Neon

1. Create a free Neon project named `firstmerge` (separate from Prahari). Region: **AWS US East (N. Virginia)**, close to GitHub Actions runners, which do most of the writing.
2. Copy the connection details. The JDBC URL looks like
   `jdbc:postgresql://<host>/<db>?sslmode=require`.
3. Flyway creates the schema on the first run. No manual SQL.

## 2. GitHub token for the sync

The built-in Actions token allows only 1,000 GraphQL points per hour. Use a fine-grained personal access token instead (5,000 points per hour):

1. GitHub, Settings, Developer settings, Fine-grained tokens, Generate new token.
2. Repository access: **Public repositories (read-only)**. No other permissions.
3. Expiry: 90 days. Put a reminder in your calendar to rotate it.

Measured cost (Dec 2026): about 4 points for a repo's first full sync, about 0 for an incremental run. 315 repos is about 1,300 points for the first run.

## 3. Repository secrets and variables

Settings, Secrets and variables, Actions:

| Kind | Name | Value |
|---|---|---|
| Secret | `FIRSTMERGE_GH_TOKEN` | the fine-grained token |
| Secret | `NEON_JDBC_URL` | JDBC URL from step 1 |
| Secret | `NEON_USERNAME` | Neon role |
| Secret | `NEON_PASSWORD` | Neon password |
| Variable | `SYNC_ENABLED` | `true` |

Then run the **Sync** workflow once by hand (Actions, Sync, Run workflow). The first run takes about 2 hours; later runs take minutes.

## 4. Check it worked

The `sync_run` table has one row per run with status `OK`, `PARTIAL` (rate budget ran low, the next run continues) or `FAILED`:

```sql
SELECT started_at, status, repos_ok, repos_failed, rate_limit_left FROM sync_run ORDER BY id DESC LIMIT 5;
```
