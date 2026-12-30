# Runbook

What to do when something breaks in production. The design behind each part is in [DECISIONS.md](../DECISIONS.md) (D29 for this file).

## Where to look

| Signal | Where |
|---|---|
| The daily uptime check failed | An open issue labelled `uptime`, with a table of which check failed |
| A scheduled job failed (sync, briefs, deploy, reviews, backup) | The Actions tab. GitHub also emails the person who last changed the workflow's schedule |
| An error a user reports | Its "Reference" code is the request id: search the Render logs for `"requestId":"<code>"` |
| API logs | Render dashboard. In production each line is one JSON object (ECS) with the request id |

## The uptime issue says…

- **Catalogue data is N h old:** Sync, its export step or Deploy is failing, or GitHub started the scheduled Sync late. Check the latest Sync run, then the latest Deploy run. The site keeps serving the last good catalogue, because a failed run publishes nothing and the export refuses an empty catalogue.
- **API ready (database) failed, API live passed:** the server runs but is not ready to serve. Readiness does not query the database after startup (Spring Boot's default readiness group holds only `readinessState`), so a Neon outage after startup does not show here; it shows as errors in the Render logs. Check the Render logs, then Neon's status page and the `NEON_*` secrets.
- **API live failed:** Render did not answer within 2 minutes. Check the Render dashboard (deploy failed, free hours used up).
- **Security headers failed:** `web/vercel.json` lost its headers, or the deploy did not pick them up.
- **Home or privacy page failed:** the Vercel deploy is broken. Open the latest Deploy run. If a code change caused it, revert that change on `main` through a PR. The merge redeploys when it touches `web/`; otherwise run Deploy by hand. There is usually no older deployment to roll back to, because each deploy deletes the previous ones.

The issue closes itself on the next passing run.

## Restore the database from a backup

Backups are nightly, encrypted, and kept for 14 days as artifacts of the Backup workflow. They hold everything but session rows, so after a restore everyone signs in again.

A restore brings back every account deleted after the backup was taken (at most 14 days). Restore only to replace a lost or broken database, never to undo a mistake in a few rows, and tell users on the site that recent deletions may need repeating.

1. Download the newest `backup` artifact from the Backup workflow and unzip it. Delete the downloaded files when you are done: the 14-day promise covers the artifacts, not copies on your laptop.
2. Restore into a throwaway database first and check it. You need Docker and gpg. `host.docker.internal` works with Docker Desktop; on Linux, use the Docker bridge address instead, usually `172.17.0.1`.
   ```bash
   docker run -d --rm --name restore-check -e POSTGRES_USER=fm -e POSTGRES_PASSWORD=fm -e POSTGRES_DB=fm \
     -p 55432:5432 postgres:17-alpine
   export PGUSER=fm PGPASSWORD=fm BACKUP_PASSPHRASE='<the passphrase>'
   DATABASE_URL=postgresql://host.docker.internal:55432/fm scripts/restore.sh firstmerge-YYYY-MM-DD.dump.gpg
   docker exec restore-check psql -U fm -d fm -c 'SELECT count(*) FROM repo'
   ```
3. If it looks right, set `PGUSER`, `PGPASSWORD` and `DATABASE_URL` to the Neon target (a new Neon branch is the safest) and run the same `restore.sh`. Then point everything at it: `SPRING_DATASOURCE_*` in Render, and the repository secrets `NEON_JDBC_URL`, `NEON_USERNAME` and `NEON_PASSWORD`, which Sync, Reviews and Backup use.

`PG_VERSION` must match the server's major version (default 17).

## The backup passphrase

Anyone signed in to GitHub can download the artifacts of a public repository, so the passphrase is the only thing protecting the backups, against unlimited offline guessing. Make it random and long, never a phrase you could remember:

```bash
openssl rand -base64 32
```

Store it in the repo secret `BACKUP_PASSPHRASE` and in your own password manager. Without it the backups cannot be read. The database URL secret should carry no credentials (they come from `NEON_USERNAME` and `NEON_PASSWORD`); the scripts pass it through the environment either way.
