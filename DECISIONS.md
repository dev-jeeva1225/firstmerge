# Decisions

Each entry: what we chose, why, what else we considered, and how to say it in an interview.

## D1. Use existing issues; never generate issues
- **Chose:** surface issues that maintainers already labelled (`good first issue`, `help wanted`).
- **Why:** maintainers are already overloaded by bot and AI noise, and generated issues would add to it.
- **Considered:** scanning repos for bugs to create issues. Rejected, because it creates work for maintainers instead of saving it.
- **Interview:** "The bottleneck is not a lack of issues; it's newcomers failing between issue and merge."

## D2. Curated repo list, not all of GitHub
- **Chose:** about 150 repos that meet goodfirstissue.dev-style criteria (labels in use, contributors, README, CONTRIBUTING, recent activity).
- **Why:** quality over coverage, predictable API usage, and briefs that work on small and medium codebases.
- **Considered:** live GitHub search over everything. Rejected because of the 1,000-result cap, noisy dead repos, and no health data.

## D3. Explain, never write the patch
- **Chose:** briefs point to files, lines, flow and tests; the user writes the code.
- **Why:** 2026 maintainers reject AI-written drive-by PRs, and the contributor needs to learn.
- **Interview:** "The product's value is the merged PR plus the person's understanding. Auto-writing the code destroys both."

## D4. Two services: Spring Boot platform + FastAPI AI
- **Chose:** Java for the scheduled, stateful platform (sync, scoring, OAuth, PR tracking); Python for parsing, embeddings and LLM tooling.
- **Why:** each ecosystem is used where it is strongest, and it shows both skill sets.
- **Considered:** a single Spring Boot service with Spring AI. Simpler, but weaker tooling for tree-sitter, embeddings and evals.

## D5. Open first, login only to track
- **Chose:** browse and read briefs anonymously; GitHub login only for PR tracking and the profile.
- **Why:** a recruiter must see value in seconds. Briefs are cached per issue, so anonymous use stays cheap.

## D6. Health score from real PR history, not stars
- **Chose:** over the last 90 days, the median time to a first maintainer reply, and the merge rate of PRs whose author had **no earlier merged PR in that repo**. We compute "newcomer" ourselves from synced PR history.
- **Why:** stars measure popularity, not friendliness to newcomers. GitHub's `authorAssociation` value `CONTRIBUTOR` also covers long-time contributors, and it may show today's status rather than the status when the PR was opened. A day-1 spike in Phase 1 checks this.
- **Considered:** `authorAssociation = FIRST_TIME_CONTRIBUTOR` alone. Simple, but possibly not valid for old PRs.
- **Spike result (2026-12-23):** in testcontainers/testcontainers-java, PR #12095 is the only PR its author ever opened there, yet GitHub returns `CONTRIBUTOR` for it today. So `authorAssociation` shows the author's current status, not the status when the PR was opened. Computing "newcomer" from our own PR history is required, not optional.

## D7. Open-source UI building blocks
- **Chose:** shadcn/ui + Motion + Magic UI + Shiki + d3-force + cmdk + Sonner.
- **Why:** proven, accessible, MIT-licensed, and we own the component code, so time goes into the product experience instead of re-inventing buttons.
- **Considered:** Monaco for the code tour. Rejected: about 2 MB, and we only need read-only highlighted snippets.

## D8. Every LLM call goes through Prahari
- **Why:** caching, budgets, failover and PII masking come for free, and the two portfolio projects reinforce each other.

## D9. Precompute briefs in a batch job
- **Chose:** a GitHub Actions cron job runs the Python brief pipeline after each sync; the click only reads a cached brief.
- **Why:** cloning and indexing a repo takes too long for a click, the Render free tier has 512 MB RAM, and batch runs keep LLM usage inside free quotas. It also makes every brief checkable before anyone sees it.
- **Considered:** generating on click and caching. Kept only as a rate-limited fallback.
- **Interview:** "I moved the slow, expensive work off the request path and made the read path a database lookup."

## D10. Evals without leakage
- **Chose:** build eval briefs from the parent commit of the real fix, and compare against a plain BM25 baseline.
- **Why:** if the fix is in the code the model sees, recall@3 is meaningless. A baseline shows whether the LLM adds anything.

## D11. Static read path for anonymous users
- **Chose:** a GitHub Actions job exports repos, issues and briefs as JSON, and Vercel serves them from its CDN. Spring Boot serves only logged-in features.
- **Why:** free Render services sleep after 15 minutes, and a cold Spring Boot start takes about a minute. A recruiter's first visit must be instant. Data changes only every 4 hours, so static files are fresh enough.
- **Considered:** a keep-alive ping. Rejected: it uses the whole 750-hour pool that Prahari shares.
- **Interview:** "Read-heavy, slowly changing data does not need a live server. I publish it like a static site and keep the server for writes and per-user state."

## D12. LLM provider chain with a local fallback
- **Chose:** Groq, then Gemini, then GitHub Models, then a small local model run by Ollama inside the Actions job.
- **Why:** free API quotas are small and change without notice. Batch jobs are not latency-sensitive, so a slower local model is an acceptable last resort, and the pipeline never needs a paid key.

## Phase 0 summary (2026-12-23)
- **What:** monorepo with `api/` (Spring Boot 4.2, Flyway V1 schema, Testcontainers test), `ai/` (FastAPI + uv, curation tool with unit tests), `web/` (React 19 + Vite + Tailwind v4 with the prototype's design tokens), one CI workflow with three jobs, and a curated repo list built from live GitHub data.
- **Why a monorepo:** one PR can change the schema, the API and the UI together, and one CI run proves they still fit.
- **Why curate with code, not by hand:** the list must be re-checked every week (repos go quiet or close to outsiders). The same rules will move into the Spring Boot sync job.
- **Curation gates:** pushed in the last 45 days; 4+ distinct outside PR authors in 120 days, at least one merged; median first human maintainer reply under 7 days; 2+ unassigned beginner issues; 500+ stars; older than one year.
- **What the first run taught us:** without the stars, age and distinct-author gates, the top of the list was young repos with instant replies and 100% merge rates, a pattern that suggests contribution farming. Bot comments had also produced "0 hour" reply times. Both are now filtered out, with tests.
- **Interview:** "My first ranking was gamed by exactly the repos a newcomer should avoid. I added gates for age, stars and distinct authors, excluded bot replies, and kept the curation report public so anyone can audit why a repo is in or out."

## D13. The sync runs as a job in GitHub Actions, not inside the web server
- **Chose:** the same Spring Boot jar starts in job mode (`--firstmerge.job=sync`, no web server), syncs, writes to Neon and exits. A scheduled GitHub Actions workflow runs it every 4 hours.
- **Why:** a sync takes minutes to hours. Inside Render it would burn the shared 750 free hours, hit request timeouts, and compete for 512 MB. Actions minutes are free for public repos, and the job reuses all the tested code, with no second codebase.
- **Considered:** `@Scheduled` inside the API (needs an always-on server); a separate Python sync (duplicates logic and tests).
- **Interview:** "One artifact, two entry points: the web server serves reads, the same jar in job mode does the heavy batch work on free CI runners."

## Phase 1 summary (2026-12-23)
- **What:** GraphQL client (timeouts, retries, `Retry-After`, stops cleanly when the rate budget runs low, token never logged); incremental sync of repos, open beginner issues and PR history; claim detection v0; repo health; `/api/v1/repos` and `/api/v1/issues` with RFC 9457 errors; a scheduled sync workflow; 34 tests (WireMock for GitHub, Testcontainers for Postgres).
- **Claim detection v0:** an assignee, or a non-maintainer, non-bot comment in the last 21 days that matches claim phrases ("can I work on this", "/assign", ...). Old claims expire, because abandoned claims are common on beginner issues. Precision and recall will be measured in Phase 5.
- **Health score:** newcomer merge rate with Laplace smoothing ((merged + 1) / (decided + 2)), so one lucky PR does not read as 100%; median hours to the first human maintainer reply; score = 60 × rate + 40 × speed. No score below 3 decided newcomer PRs, and "closed to outsiders" when 5+ outside PRs were decided and none merged.
- **What we learned:**
  - A live spot check found 2 of 8 "newcomers" in apache/druid had merges older than our 365-day history. We now check each outside author once with a batched GraphQL search (20 authors per query) and cache it in `prior_contributor`. It reclassified 13 druid authors, 20 across three repos.
  - Measured on live data: about 4 GraphQL points for a first full sync of a big repo, about 0 for an incremental one; about 20 seconds per repo, dominated by GitHub, not the database. Writes are batched anyway, because Neon is remote.
  - Spring Boot 4 moved `RestClient.Builder` into its own starter, and the JDK client's h2c upgrade breaks plain-HTTP mocks; both are fixed and noted in code.
- **Curated list:** 315 of 730 candidates pass the gates. Stack detection now reads build files, which raised Spring Boot repos from 1 to 13 and FastAPI from 5 to 17.
- **Interview:** "The health score had to be honest about small samples and about history we cannot see. Smoothing fixed the first; a cached, batched prior-merge check fixed the second, and I found that bug by checking our numbers against GitHub by hand."
- **Independent review before the PR (2026-12-23):** a separate reviewer read the diff without my reasoning and found 3 blockers, 2 majors and 9 minors. All are fixed, each with a test (55 API tests now):
  - **Blockers:**
    - An unexpected exception could abort the run and leave `sync_run` stuck at RUNNING. Each repo is now isolated, and the run is closed in `finally`.
    - The PR cursor could jump past PRs that a page cap left unfetched. It now advances only after a complete pass, or on the first backfill.
    - The prior-merge check used one global date, which missed history gaps. It now checks each author against the date of their own first stored PR.
  - **Majors:**
    - Claim phrases had gaps ("I would like to work on this") and false hits ("I'll take a look").
    - The median reply time ignored unanswered PRs, so a repo that ignores 9 of 10 PRs looked fast. Unanswered PRs now count with their waiting time.
  - **Minors:**
    - Archived repos and repos removed from the curated list are hidden.
    - The issue page cap no longer closes unseen issues.
    - Primary and `RATE_LIMITED` rate limits stop the run cleanly; secondary limits wait at least 60 seconds.
    - The client no longer sleeps after its last attempt.
    - Failed search aliases are not cached.
    - Reply detection reads 20 comments and reviews instead of 5.
    - Every API error is ProblemDetail.
  - **Effect on live data:** testcontainers' median wait rose from 113 h to 450 h, and Infisical's newcomer merge rate fell from 62% to 29%. The numbers are less flattering and more true, which is the point of the product.
- **Measured after fixes:** a first sync of 3 big repos takes 70 s; the next run takes 11 s, JVM start included.
