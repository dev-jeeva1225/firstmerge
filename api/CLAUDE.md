# api/ (Spring Boot platform)

Owns the product data: curated repos, GitHub sync, repo health, claim detection, the issues API, GitHub OAuth and PR tracking.

## Stack

Java 21, Spring Boot 4.2 (MVC, virtual threads), `JdbcClient` (no JPA), Flyway, Postgres 16. Tests: JUnit 5, Testcontainers (`postgres:16-alpine`), WireMock for GitHub (from Phase 1).

## Rules

- **Migrations:** new schema = new file `src/main/resources/db/migration/V<n>__<name>.sql`. Never edit a migration that is on `origin/main` (a hook blocks it). Use the `new-migration` skill.
- **SQL:** explicit SQL through `JdbcClient`, named parameters, no string concatenation of user input.
- **GitHub API:** one client class, GraphQL for bulk reads, conditional requests (ETag) for REST, back off on `403/429` with `Retry-After`, log remaining rate limit. Never log tokens or response bodies.
- **Newcomer metric:** computed from `pr_history` (an author's first PR in the repo). Never use `authorAssociation` for it: it reflects current status (spike in `DECISIONS.md` D6).
- **Errors:** `/api/**` returns RFC 9457 `ProblemDetail` with fixed, safe messages.
- **Memory:** must run in Render free (512 MB total). Reuse the JVM flags from Prahari's Dockerfile; measure startup memory when adding heavy dependencies.
- **Login (D22):** GitHub OAuth with no scope. Keep only the GitHub id and public profile (`app_user`); never store the user's OAuth token (`NotStored` in `auth/SecurityConfig`). Sessions are Spring Session JDBC. Everything is public except `/api/me/**`; POSTs need the CSRF header (`X-XSRF-TOKEN`).
- **PR tracking (D23):** a user tracks only PRs they authored, on listed repos, at most 10. GitHub is read with the app's token (`track/PrFetcher`), text is capped, and the `track` job refreshes open PRs from the Actions cron.
- **Review explanations (D24):** the `review_explanation` table is written only by the Python job (`ai/.../review/batch.py`). The API reads `ok` rows and adds them to each review at read time; it never stores them inside `tracked_pr.reviews`, and an unreadable row is skipped, never an error.
- **Profiles (D25):** opt-in (`app_user.profile_public`, off by default). Visitors never call the API for a profile: the export job writes `profiles/<login>.json` for public users with a merged PR, rebuilt from scratch each run. `/api/me/profile` is only the owner's preview and switch. A profile holds public GitHub fields only, never the GitHub id.
- **Rate limits (D27):** every new endpoint gets a rule in `limit/RateLimits.RULES`. Signed-in endpoints count per GitHub user; anonymous ones per IP with a global ceiling. Anything that spends the app's GitHub token also gets a global ceiling. Health checks stay unlimited. No CORS: the API is same-origin behind the Vercel rewrite.
- **Delete my data (D28):** `DELETE /api/me` must remove everything about a user. A new table with user data gets `ON DELETE CASCADE` from `app_user` (or an explicit delete in `UserDao.delete`) and a line in the deletion test. Sessions are found by `SessionUser.getName()` (`github:<id>`); never change that format without migrating `spring_session.principal_name`.
- **Opt-out (D28):** `data/opt-out.txt` is read by the sync job before each run; every catalogue, export and tracking query keeps `NOT opted_out`.
- **Logs (D29):** every request carries a `requestId` (MDC, `X-Request-Id`, and the 500 message). Production logs are ECS JSON (`application-prod.yaml`). Never log tokens, emails, IPs or request bodies; log a rule or a count instead.
- **Export (D29):** the export refuses an empty catalogue, so a broken run never replaces the last good files.
- **Image (D30):** `api/Dockerfile` is what Render runs and what `loadtest/run.sh` measures. Rerun the load test after a change that adds a dependency or a heavy query, and commit the result. `firstmerge.rate-limits.enabled=false` exists only for the load test's capacity run and is refused at startup unless the `loadtest` profile is active; never set either anywhere else.
- **Production settings (D31):** under `prod`, `config/ProductionSettings` refuses to start on a localhost or missing database, a non-https public URL, or no OAuth App. A new setting that must not fall back to a local default gets a check there.
- `/livez` never touches the database. Readiness is `/actuator/health/readiness`.

## Commands

```bash
./mvnw -B verify                    # all tests, Docker required
./mvnw -B -Dtest='ClassName' test   # one test class
```
