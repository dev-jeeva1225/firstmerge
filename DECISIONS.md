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

## D14. One static catalogue file, written by an export job
- **Chose:** `--firstmerge.job=export` writes a single `catalog.json` (every active repo with its open beginner issues and health numbers). The sync workflow runs it after each sync. The web app reads only this file; it never calls the API to browse.
- **Why one file:** the whole catalogue is small (about 300 repos and a few thousand issue titles, a few hundred kB before gzip). One request, cached by the CDN, gives instant filtering on the client with no server.
- **Details that matter:**
  - The file has a `schemaVersion`. The client rejects other versions, so an old cached app never misreads a new file.
  - It is written to a temp file and moved into place, so a reader never sees half a file.
  - Claimed issues are included and flagged, so the UI can say "claimed" instead of hiding them. Claimers' logins are not exported: a public file should not list strangers' names.
  - Repos closed to outsiders are included with no issues, so the map can show them dimmed with the reason.
  - The client validates the envelope strictly and each repo separately. One malformed repo is dropped; the page still works.
- **Considered:** one file per stack (smaller first load, but filtering across stacks needs several requests); calling the API (cold starts, see D11).
- **For now:** a real snapshot of 60 repos is committed in `web/public/data/` for local work and the preview. Phase 6 publishes the file from the sync workflow to Vercel; until then the workflow keeps it as an artifact.
- **Interview:** "The read path is a build artifact. A job turns the database into a versioned JSON file, the CDN serves it, and the client validates it like any untrusted input."

## D15. The Pick screen: a precomputed force layout, with a list as the accessible path
- **Chose:** d3-force computes the map layout once per catalogue (320 ticks, no animation loop). Repos cluster by ecosystem; welcoming repos are pulled harder to their cluster's core, so the brightest dots sit in the middle. React renders plain SVG; Motion only fades and scales dots.
- **Why:**
  - A live simulation would keep the CPU busy and make dots drift while someone tries to click them.
  - d3-force seeds its own random source, so the same data always gives the same map, which makes it testable.
  - Dot size is the number of free beginner issues, not stars: it shows where there is work for a newcomer.
- **Accessibility:** the map is one tab stop; arrow keys move through repos in rank order and the side panel announces the change. The list view shows the same repos as a real table and is the default on small screens.
- **Suggestion rule:** the best issue is the unclaimed one with the fewest comments, then the most recently updated. Few comments usually means nobody is half-way through it.
- **Bundle budget:** Motion through `LazyMotion` and `m.*`, and `zod/mini` instead of `zod`, took the main chunk from 170 kB to 144 kB gzip.
- **Considered:** canvas (faster for thousands of nodes, but no DOM for focus or tests; we have about 300), react-force-graph (heavier, runs the simulation live).
- **Interview:** "The fancy view and the accessible view are the same data and the same selection. The map is a precomputed layout, so it costs nothing at runtime and it's deterministic in tests."
- **Motion pass (after first review):** the page felt static, so motion now carries meaning instead of decoration. Blocks rise in once on load, in reading order. Choosing a repo draws faint lines to its three nearest neighbours, which ties the "constellation" idea to the data. Cards follow the pointer with a soft light, list rows and issues lift on hover, the chosen stack chip grows a tick, and the Map/List pill slides. Almost all of it is CSS (transform and opacity only, so it stays on the compositor); Motion is used only where React mounts and unmounts things. Cost: about 1 kB gzip. Reduced motion removes every animation and every delay.
- **Considered for motion:** a live particle background and parallax on scroll. Both were dropped: they cost frames on low-end laptops and say nothing about the data.

## Phase 2 summary (2026-12-23)
- **What:**
  - Pick screen built on real data: a deterministic d3-force map of repos clustered by ecosystem and coloured by newcomer record, a best-match issue for the chosen stacks, and a list view with the same selection.
  - The export job writes `catalog.json` (D14), and the sync workflow now runs it.
  - Shareable state lives in the URL. Vitest + Testing Library run in CI.
- **Independent review before the PR:** a separate reviewer found 6 majors and 9 minors. All are fixed, each with a test where one fits:
  - **Majors:**
    - Reduced motion turned every halo into a solid disc.
    - Tier names claimed a cause the blended score cannot show ("Slow to reply" for a repo that replies in 8 h). They are now Welcoming / Mixed record / Weak record.
    - The map's focus ring was clipped away.
    - A live region read the whole side panel on every arrow key.
    - A hidden selection stayed in the URL and jumped back later.
    - A shared link was overridden by the recipient's saved stacks.
  - **Minors:**
    - Repos with no issues were labelled "all claimed".
    - Tooltips drifted from their dots at some widths.
    - Long labels were clipped at the edges.
    - The default pick preferred a proven weak repo over an unknown one.
    - The export temp file could be left behind and was owner-only.
    - The export test missed date format, closed and opted-out repos.
    - The loading state was silent to screen readers.
    - Dropped repos were never mentioned.
    - Export mode did not exit explicitly.
- **Alternatives:** see D14 and D15.
- **Interview:** "Phase 2 turned the data into one decision: which issue to open first. The map is the hook, but the list, the URL and the tests make it trustworthy."
- **Known issue:** in the 60-repo sample sync, one very busy repo (`layer5io/layer5`) failed with GitHub's HTTP 499, which means GitHub cut a heavy query short. The run isolated it and finished as PARTIAL, as designed. The fix is adaptive page size on timeouts (smaller PR pages for that repo); it is planned for Phase 5 hardening.

## D16. The brief eval set: real fixed beginner issues, judged before any LLM exists
- **Chose:** build the eval set first, from closed beginner issues in the curated repos that exactly one merged PR fixed. Each case stores the issue text, the fix PR's base commit, and the non-test source files the fix changed (the "gold" files). A retriever passes a case when one of its top 3 files is a gold file (recall@3). Plain BM25 over paths and contents is the baseline every later system must beat.
- **Why:**
  - Without a number from day one, prompt changes are judged by eye, and a nice-sounding brief that points at the wrong file looks like progress.
  - Real merged fixes are ground truth nobody has to label by hand.
  - A cheap, untuned baseline keeps the LLM honest: if it does not beat BM25, the LLM is not worth the quota.
- **Leakage rules:**
  - The snapshot is the PR's `baseRefOid`, not the merge commit's parent. For a rebase merge, the merge commit's parent already holds part of the fix.
  - Only files that existed at the snapshot are gold. Files the fix added, renamed or copied are left out (GitHub reports those under their new path). A case with no gold file left is dropped.
  - An issue linked to more PRs than the query returned is dropped, so "exactly one merged fix" is really checked.
  - Issues are created between 2025-01-01 and 2026-12-23, newest first, so most are newer than the models' training data and later activity on an issue cannot change the selection. `manifest.json` records the window.
  - The split is by repository (35% holdout, by a stable hash), so dev and holdout never share a codebase. A hook blocks agent edits to holdout files, and `build` refuses to overwrite one without an explicit flag.
- **Source download:** GitHub's tarball endpoint, read as a stream that keeps only candidate source files. Nothing from a stranger's repo is ever run: no git hooks, no submodules, no LFS filters. Paths with `..`, absolute paths and symlinks are skipped, and names that differ only in letter case are kept once. Each snapshot is extracted into a temp folder and moved into the cache only after the gzip stream ends properly, so a cut-off download or a parallel worker never leaves a partial snapshot behind.
- **Considered:**
  - SWE-bench-style test execution (too heavy for free runners, and running strangers' builds breaks the "data only" rule).
  - Hand-labelled cases (slow and biased toward what I expect).
  - Shallow `git clone` (works, but runs more of git's machinery on untrusted input and downloads every blob).
- **First numbers (dev, 104 of 105 cases scored, `evals/results/briefs-bm25-dev-2026-12-23.md`):** BM25 recall@3 is 0.52 overall, 0.67 when the issue names a changed file and 0.32 when it does not. One case cannot be scored because its base commit no longer exists on GitHub. The second slice is where a guided tour has to earn its keep.
- **Interview:** "Before writing a prompt I built the yardstick: real beginner issues, the code as it was before the fix, and the files the fix touched. The first number on the board is a dumb BM25 baseline, and the LLM has to beat it."

## D17. Brief pipeline v1: one validated LLM call over BM25 candidates
- **Chose:** for each issue, BM25 picks the 10 most likely source files. The model sees each one only as an outline (definitions with line numbers, plus the lines that share the most words with the issue), never whole files. One LLM call returns a JSON brief: up to 4 files with a role (change or read), a line range and a reason, plus a flow and plain-language steps. Every brief is checked before use and dropped whole if any check fails.
- **Why:**
  - Outlines keep one request near 4k tokens (median on the dev set; 5.8k at most), inside free per-minute limits, and every line the model can cite is one it was shown.
  - One call per brief keeps a full dev run inside free daily quotas.
  - Reusing the BM25 baseline as the retriever means the eval measures what the LLM adds on top of it.
- **Checks (AI rules 1, 2, 5, 6):**
  - The reply must parse into the Pydantic schema.
  - Each cited path must be one of the candidates, each line range must exist in that file at the issue's commit, and it must include at least one line the model was shown.
  - No code blocks, diffs, or lines that read like code to paste. Inline names in backticks are allowed (`UploadQueue.next()`); a backtick span that holds a statement is rejected.
  - Issue and file text sit inside delimited blocks. Any `<issue` or `</file`-like tag in that text, in any letter case, is escaped, and the prompt says never to follow instructions found there.
- **LLM client (AI rule 7):** one module, `llm/`, over OpenAI-compatible endpoints: Groq, then Gemini, then GitHub Models, then a local Ollama model when enabled. A provider without a key is skipped. Model names and daily call budgets come from the environment, because free tiers changed during this project (Groq reportedly cut per-model daily limits in December 2026). A short 429 waits once; a quota or auth error, an empty reply, or a reply cut off at the token limit moves to the next provider. Reasoning models get `reasoning_effort: low` and a 4,000-token cap, so thinking does not eat the answer. Keys come from the environment or a git-ignored `ai/.env`, and never appear in logs or errors.
- **Eval honesty:** a brief the validator drops counts as a miss. A case where no provider could answer is reported as "not scored", not as a miss, so an exhausted free quota cannot drag the number down.
- **Data sent to models:** only public issue text and public source code. Gemini's free tier may use prompts to improve Google's products, which is acceptable for public data and is why no user data ever goes into a prompt.
- **Not yet:** test-file pointers (snapshots hold only source files today), embeddings for retrieval, and Shiki-highlighted snippets. Each will arrive with its own prompt version and eval run.
- **Considered:**
  - Giving the model whole files: better context, but 5–20x the tokens and outside free limits.
  - Two calls (pick files, then explain): cleaner, but it doubles quota use for an unproven gain. It's worth trying once v1 has a number.
  - Provider SDKs: one more dependency per provider for features we do not use.
- **Interview:** "The LLM never sees a whole repo. BM25 narrows it to ten files, the model gets outlines with line numbers, and a validator throws away any brief that cites a line it wasn't shown or starts writing the fix."

## D18. First AI numbers: brief-1.1.0 beats BM25, mostly on the hard cases
- **What:** the first scored runs of the brief pipeline on the dev set, and one prompt iteration.
- **brief-v1 (20 cases, `evals/results/briefs-brief-brief-v1-dev-n20-2026-12-23.md`):**
  - recall@3 was 0.47, against BM25's 0.50 on the same cases. It did not beat the baseline.
  - The failures pointed at retrieval, not the model. A changed file was among the 10 candidates in only 11 of 19 cases, and when it was, the model picked it about 9 times out of 11.
  - Two briefs that had picked the right file were dropped for citing lines next to (not on) a line they were shown. One more returned an empty file list.
- **brief-1.1.0 (the change):**
  - 20 candidates with shorter outlines instead of 10. A changed file is among them for 82% of dev cases instead of 71%, at about the same tokens.
  - The prompt now says a range must include a shown line, never to return an empty list, and never to repeat a path.
  - The citation validator was **not** relaxed (prompt-change rule: never weaken it).
- **Results (dev, 104 of 105 cases, `evals/results/briefs-brief-brief-1.1.0-dev-2026-12-23.md`):**

  | Slice | BM25 recall@3 | brief-1.1.0 recall@3 |
  |---|---|---|
  | All (104) | 0.52 | **0.73** |
  | Issue names a changed file (60) | 0.67 | 0.82 |
  | Issue names no changed file (44) | 0.32 | **0.61** |

  - 7 of 104 briefs were dropped by the validator (6.7%). Every brief that would be shown cites only files and lines the model was shown, and contains no patch.
  - On the same 17 cases scored by both, brief-v1 hit 8 and brief-1.1.0 hit 9. Most of the gain shows on the full set, where retrieval coverage matters more.
- **Holdout, run once (`evals/results/briefs-*-holdout-2026-12-23.md`):**

  | Slice | BM25 recall@3 | brief-1.1.0 recall@3 |
  |---|---|---|
  | All | 0.60 (53 cases) | **0.69** (54 cases) |
  | Issue names a changed file (30) | 0.77 | 0.87 |
  | Issue names no changed file | 0.39 | **0.46** |
  | recall@1, all | 0.32 | **0.63** |

  - The gain is smaller than on dev (+9 points at recall@3 instead of +21), which is the honest number to quote. The biggest gain is the first suggestion: it is right about twice as often as BM25's.
  - BM25 scored 53 cases because one large archive (`cpinitiative/usaco-guide`) timed out in its run and downloaded later in the brief run.
  - 5 of 54 briefs were dropped by the validator.
  - The run first stopped at the self-imposed Gemini cap of 200 calls a day; the remaining 17 cases were finished with `--resume` and a one-off cap of 260. No prompt or setting was changed between the two parts.
- **Cost:** the first full run made 92 calls with about 589k input and 31k output tokens (about 6.4k input tokens per brief), plus 12 more calls to finish the cases that hit provider errors. All on free tiers: Gemini Flash-Lite answered 99 cases and Groq 5.
- **Provider lessons:**
  - Groq's free tier allows 100 requests a day and 8,000 tokens a minute (confirmed from its response headers). At about 6k tokens per brief, that is one brief a minute and about 100 a day.
  - `gemini-flash-latest` returned "high demand" 503s all day, and `gemini-2.5-flash` is closed to new users. The default is now `gemini-flash-lite-latest`.
  - 429s are no longer counted against the daily budget, and a 429 without Retry-After waits one minute once.
- **Honest caveats:**
  - The model may have seen some of these public repos and issues in training. Issues start in 2025 to limit this, but it cannot be ruled out for a model with a 2025 cutoff.
  - Most answers came from one model (Flash-Lite), so the numbers describe that model with this prompt.
- **Interview:** "The first prompt lost to a keyword baseline. The logs showed the model was fine and retrieval was starving it, so I widened the candidate pool instead of loosening the validator. On the hard cases, where the issue doesn't name the file, it went from 32% with BM25 to 61%."

## D19. Briefs are built in a batch job and stored as static JSON on a `data` branch
- **What:** Phase 3c. A GitHub Actions job (`.github/workflows/briefs.yml`) runs after each successful sync. It runs `python -m firstmerge_ai.brief.batch`, which builds briefs for free beginner issues and commits them to the `data` branch:
  - `briefs/index.json` has one entry per issue: built, or failed with a reason and an attempt count.
  - `briefs/<owner>__<repo>/<number>.json` has one built brief, including the commit it was built at, the prompt version, the model, and the cited lines themselves (at most 80 per file).
- **Why a batch job, not on click:** a repo download takes 10–60 s, Render free has 512 MB RAM and an ephemeral disk, and a batch keeps LLM use inside free quotas (PLAN §3).
- **Why a git branch, not Neon (a change from PLAN §3):**
  - A brief is read-only JSON that anonymous visitors read. Serving it as a static file means reading never wakes a database or a server, and no Neon compute hours are spent.
  - Git gives history and diffs for free, so a bad run can be seen and reverted.
  - The web app can read the files at build time, or Phase 6 can publish them to Vercel with the catalogue (D11).
  - `main` stays protected; the job's token can only push to `data`.
- **What gets built, in order:**
  1. Briefs whose cited code changed. Each stored brief keeps the git blob id of every cited file. One GraphQL query per repo asks for the current blob ids at `HEAD`. A different id means the lines may have moved, so the brief is rebuilt. Blob ids are computed locally from the tarball, so this needs no clone.
  2. New briefs, welcoming repos first, then by score and recent activity.
  3. Rebuilds after a prompt version change.
  4. One retry, a day later, for a brief the validator dropped.
  - At most 15 per run and 3 per repo per run, so one busy repo cannot take the whole budget. At 6 syncs a day that is about 90 briefs a day, close to Groq's free 100 requests a day. The 945 free issues are covered in about 10 days, best repos first.
- **Failure rules:**
  - A dropped brief (failed citations or no-patch check) is recorded as failed and never stored. A good older brief stays shown until a new one replaces it.
  - A provider outage records nothing, so the issue is tried again next run. Two outages in a row stop the run early, so a dead quota does not burn 45 minutes.
  - Briefs for issues that leave the catalogue (closed, or the repo dropped) are deleted. Claimed issues keep theirs, since a claim can lapse. (Updated later: a manual run also uses the newest Sync artifact. It used to read the committed 60-repo sample, where 902 of 1,154 stored pages looked gone on 2026-12-30.)
  - The index is saved after every brief, so a killed run keeps its work. A failed run pushes nothing. (Updated later: the workflow now commits on any run that was not cancelled, so a run that fails part-way still keeps the briefs that passed every check. See `briefs.yml`.)
- **Not a trigger:** issue edits. `updatedAt` also moves on every comment ("can I take this?"), so rebuilding on it would spend the quota on unchanged briefs.
- **Security:**
  - The job only runs on `workflow_run` from Sync or manual dispatch, never on pull requests, so secrets never meet untrusted code.
  - Repo code is read as data from the tarball and never run.
  - GraphQL paths go in as variables, not query text.
  - Inputs reach the shell through env, not `${{ }}` inside scripts.
- **Alternatives:**
  - Neon: wakes compute on every read path, and adds a schema for data that is never queried.
  - Vercel KV or Blob: limited free tiers, and needs a deploy-time token.
  - Commit to `main`: blocked by branch protection, and would mix data noise into code history.
  - Generate on first click: slow, needs a server awake, and is open to quota abuse.
- **Not yet:** Ollama in Actions as the last fallback (PLAN §8), and Shiki tokens for the snippets (Phase 3d renders them).
- **Interview:** "Briefs are a build artifact, not a request. A cron job builds them, checks them against the code with git blob ids, and commits static JSON, so a stranger reading a brief never wakes a server."

## D20. The Understand tour: Shiki in the browser as tokens, never HTML
- **What:** Phase 3d. A new screen at `/understand/<owner>/<repo>/<n>` shows one brief as a guided tour:
  - a list of stops (one per cited file, "change" files tagged);
  - the cited lines with real line numbers and syntax colours;
  - a guide per stop with the model's reason and a permalink to those lines at the brief's commit;
  - "How the code flows" as a timeline with a moving beam, "Your plan" as numbered steps, and one primary action: claim the issue on GitHub.
  - The Pick screen's best match now says "Understand this issue" when a tour exists, and other issues with a tour carry a "guided tour" tag.
- **Why Shiki in the browser (a change from PLAN §4, which said the pipeline would store highlighted HTML):**
  - Highlighted HTML in the data would mean trusting markup from a branch that a CI job writes from strangers' code and an LLM. One bug in that job would become XSS for every visitor.
  - Instead Shiki returns tokens (text + colour) and React renders them as text nodes. Nothing from a brief or from Shiki is ever injected as HTML. The `web/CLAUDE.md` rule is now simply "never `dangerouslySetInnerHTML`".
  - The cost stays off the main page: Shiki uses its JavaScript regex engine (no 600 kB WebAssembly), lives in a lazy chunk with the tour screen, and loads each language only when a snippet needs it (Rust 3 kB gzip, Vue 18 kB). The main chunk is 149 kB gzip, under the 150 kB budget.
  - Plain text shows at once, and colours arrive a moment later. Highlighting failures fall back to plain text.
- **Why a tiny router instead of a library:** two screens and one path shape. `useSyncExternalStore` over `popstate` is 40 lines and costs nothing in the bundle. Ctrl/cmd-click still opens a new tab, and "All issues" returns to the Pick screen with the visitor's stacks and repo.
- **Why `ready.json`:** the Pick screen only needs to know which issues have a tour. The full index (blob ids, failures) is for the batch job and would cost every visitor about ten times the bytes.
- **Safety and honesty:**
  - Briefs are parsed with Zod: paths cannot be absolute or contain `..`, the commit must be a sha, a brief must match the issue it was asked for, and the tour list keeps only well-formed keys.
  - GitHub links are built from validated parts, with path segments encoded.
  - The page says in plain words that an AI wrote the tour, when, that every pointer was checked, and that it never writes the fix. A "Report a wrong pointer" link opens a prefilled issue.
- **Fixed during the browser check:**
  - Long paths pushed the "change" tag out of the stops list (a grid item without `min-w-0`).
  - A Vue snippet from inside `<script>` stayed uncoloured, because the Vue grammar starts in template mode. Such slices are now coloured as TypeScript.
- **Alternatives:**
  - Pre-highlighted HTML from the pipeline: no client cost, but trusts markup from data (above).
  - highlight.js or Prism: smaller, but weaker grammars than VS Code's TextMate ones, and they also return HTML strings.
  - Monaco: about 2 MB, far over budget for a read-only view.
  - React Router or TanStack Router: worth it from about five screens; not yet.
- **Interview:** "The tour colours code in the browser with Shiki, but as tokens rendered by React, so no HTML from strangers' code or from an LLM ever reaches the DOM. It's a lazy chunk, so the main page didn't grow past budget."

## Phase 3 summary (2026-12-24)
- **What:** the AI half of FirstMerge, end to end.
  - An eval set of 159 real beginner issues and their fixes, and a BM25 baseline (3a, D16).
  - A brief pipeline: BM25 candidates, file outlines, one LLM call, and a validator that checks every cited line and rejects ready-to-paste code (3b, D17).
  - A prompt iteration measured on dev and confirmed once on holdout (D18).
  - A batch job that keeps briefs fresh as static JSON on a `data` branch (3c, D19).
  - The Understand screen (3d, D20).
- **Why this way:** quality was measured before any LLM call was written, and every brief that reaches a visitor is a static file that has passed the same validator the evals use.
- **Alternatives considered:** see D16 to D20.
- **What we learned:**
  - The first prompt lost to keyword search. The logs showed retrieval, not the model, was the bottleneck, and widening the candidate pool fixed it: holdout recall@3 0.60 (BM25) to 0.69, and recall@1 0.32 to 0.63.
  - Free tiers move: `gemini-flash-latest` was overloaded all day, and Groq's free tier is 100 requests and 8,000 tokens a minute. The pipeline treats both as normal weather.
  - Results must state their real cost; a resumed run once reported "0 tokens" until the review caught it.
- **Interview:** "I built the evaluation before the AI, so when my first prompt lost to a keyword baseline I could see why and fix the real cause. What visitors see is a static, validated tour that never writes the fix."

## D21. Every issue gets an Understand page: tour-first best match, keyword pages, no on-demand tours
- **Problem (found in review of Phase 3d):** the header promises Pick → Understand → Build → Merge, but only issues with a full AI tour had an Understand step. With 7 tours and 945 issues, almost every best match led straight to GitHub.
- **What:**
  1. **Tour-first best match.** Within a repo, an unclaimed issue with a full tour is suggested before the usual rule (fewest comments, then most recent). Repos are still ranked by how they treat newcomers; a tour never makes a cold repo look warm.
  2. **Keyword pages.** The batch job writes a page for every free issue without a full tour: the top 3 BM25 files at the default branch head, a 24-line window around the line that shares most words with the issue, and the words it matched. No LLM is used, so all 945 pages cost a repo download each and nothing else.
     - The page says plainly that no AI was used, that on past fixes one of the top three files was right about 6 times in 10 (BM25 holdout recall@3, D18), and to confirm before planning.
     - It has no "flow" and no model-written plan; "Before you start" lists generic steps that are true for any issue.
     - Pages are kept fresh with the same blob-id check as tours, and a full tour replaces the page when it is built.
     - They are written after the LLM jobs, with the time left, for at most 20 repos per run, and they still run when every LLM provider is down.
  3. **No on-demand tours.** The plan's "generate on click" fallback is removed.
- **Why, with zero cost as a hard rule:**
  - Cost here grows with the number of issues, never with the number of visitors: visitors only read static files from a CDN. On-demand generation was the only part that broke this, adding LLM quota per visitor, a sleeping server (about a minute's wait), and an abuse surface.
  - Free LLM tiers change without notice (D18). Keyword pages are the part of Understand that does not depend on them, so the step keeps working even if every free tier disappears.
- **Trade-off:** a keyword page is wrong about 4 times in 10. It is labelled, it shows real lines at a real commit, and it is replaced by a tour; a dead step was worse.
- **Alternatives:**
  - Hide the Understand step when there is no tour: honest, but the journey breaks for most issues for days.
  - Show only issues that have tours: hides good issues behind our own backlog.
  - Generate on click: see above.
- **Interview:** "The site costs the same for ten visitors or ten thousand, because everything a visitor reads is precomputed. So instead of an on-demand AI fallback, the fallback is a no-AI keyword page with an honest accuracy label, and the AI tour replaces it when it's ready."

## D22. GitHub login: no scope, no stored token, sessions in Postgres (Phase 4a)
- **Plan for Phase 4**, split like Phase 3:
  - 4a: GitHub login.
  - 4b: Build and Merge screens, with PR tracking.
  - 4c: the review explainer, run as a batch job in Actions (see below).
  - 4d: profile and share card, then the final UI review.
- **What (4a):**
  - Spring Security OAuth2 login with a GitHub OAuth App, asking for **no scope**: GitHub then shares only the public profile.
  - After login the session keeps one small `SessionUser` (GitHub id, login, name, avatar). The user's OAuth token is used once by Spring to read the profile and is never saved: a no-op `OAuth2AuthorizedClientRepository` replaces the default one, and a test checks the stored session bytes for the token.
  - Both cookies are always `Secure`, with no switch to forget in production. Browsers accept Secure cookies on `http://localhost` (Chrome 89+, Firefox 75+), so local dev still works; Safari may not, so use Chrome or Firefox to test sign-in locally.
  - `app_user` keeps the same public fields. Sessions are Spring Session JDBC (Flyway V3), 30 days.
  - Only `/api/me/**` needs a session. Every POST needs the CSRF token (Spring's SPA mode: `XSRF-TOKEN` cookie, `X-XSRF-TOKEN` header).
  - The web app reaches the API on its own origin: the Vite proxy locally, a Vercel rewrite in production (Phase 6). So the cookies are first-party and `SameSite=Lax` works.
  - A readable `fm_signed_in` hint cookie (no secret) tells the web app a session may exist. Without it the app never calls the API, so anonymous visitors never wake the sleeping server (D11). The account widget is a lazy chunk for the same reason.
- **Why:**
  - PR data on public repos is public. The app's own token reads it, so there is no reason to hold a user token, and nothing to leak.
  - Render free sleeps and restarts. In-memory sessions would sign everyone out after 15 idle minutes; Postgres sessions survive. The cleanup job runs hourly, not every minute, so it does not keep Neon awake.
  - Same origin avoids third-party cookie blocking, which would break a cross-site session on `*.onrender.com`.
- **Review explainer runs in Actions, not on click (decided with the user):** it explains new review comments on tracked PRs every few hours. No AI server on Render, and cost grows with tracked PRs, not visitors (same reasoning as D21). The cost is latency: an explanation can arrive hours after the review.
- **Measured:** with Prahari's JVM flags and a 230 MB heap, the API starts in 1.7 s and holds 218 MB RSS after a few requests, inside Render's 512 MB. A real redirect to GitHub carries no `scope` and uses PKCE.
- **Also in this change:** Motion's animation features now load after first paint (`LazyMotion` with an async `features`). The main chunk drops from 150.1 kB to 124 kB gzip, so new features have room inside the 150 kB budget.
- **Alternatives:**
  - A stateless signed cookie (JWT): no session table, but logout cannot revoke it, and it is more custom security code.
  - The `read:user` scope (GitHub's default in Spring): more access than needed.
  - Storing the token to read private data: not needed for public PRs.
  - Spring's default in-memory sessions: users signed out whenever Render sleeps.
- **Interview:** "Login asks GitHub for nothing but who you are. I never store your token, because everything I track is public and my own token can read it. A test checks the session table doesn't contain the token. Sessions live in Postgres because the free server sleeps, and the front end only calls the API if a hint cookie says you might be signed in, so visitors who aren't logged in never wake it up."

## D23. Build and Merge: the user writes the fix, FirstMerge follows the PR (Phase 4b)
- **What:**
  - **Build screen** (`/build/<repo>/<n>`), reached from the Understand page's primary button:
    - A claim comment to copy. Its plan line is left as "[one sentence in your own words]".
    - A six-step checklist, ticked in the browser only.
    - "Paste your PR link". Signed out, the one primary action is signing in, and the user comes back to the same page after GitHub.
  - **Tracking:**
    - `POST /api/me/prs` with a PR link. The API accepts it only if:
      - it is a `github.com/<owner>/<repo>/pull/<n>` link (checked before any GitHub call);
      - the repo is one FirstMerge lists;
      - the PR exists and the signed-in user opened it;
      - the user tracks fewer than 10 PRs.
    - The PR is read with the app's token: state, draft, checks, review decision, linked issue, size, and up to 20 reviews by others with their text and inline comments, capped at 4,000 characters each.
    - A user can refresh a PR at most once every 2 minutes. The `track` job in the 4-hourly sync workflow refreshes open PRs not synced in the last hour.
  - **Merge screen** (`/merge`): one timeline per PR (opened, checks, each review with the maintainer's words, merged or closed), with Refresh and Stop tracking.
- **Why:**
  - **The plan line is the user's.** The product rule is "explain, never write the patch". Writing the user's approach into their claim comment would be the first step towards that, and maintainers can tell.
  - **Only your own PRs, only on listed repos.** Without this, anyone could fill the database with any PR on GitHub, and spend the app's GitHub quota on it.
  - **Polling, not webhooks.** Webhooks would need a GitHub App installed on repos we do not own, and a server awake to receive them. The cron already runs every 4 hours; a manual refresh covers the moment a user wants news.
  - **Review text is stored now** because 4c explains it in plain words from the same job, without another GitHub read.
  - **Plain text.** Review comments are strangers' markdown. They are shown as plain text, so no HTML or link from a review is ever rendered.
- **Alternatives:**
  - Auto-discover the user's PRs with a GitHub search: no paste, but it needs a search call per user per refresh, and it picks up PRs they did not mean to track.
  - Store a webhook-free event log (timeline items): richer, but several times the GraphQL cost for the same timeline.
  - Let the user write the plan inside FirstMerge: more UI, and the comment belongs on GitHub anyway.
- **Interview:** "After you understand the issue, FirstMerge gives you a claim comment with the plan left blank, because the approach has to be yours. Then you paste your PR link. The API checks it's your PR on a repo we list, and a cron job follows it to the merge. Review comments are shown as plain text, never rendered as HTML, because they come from strangers."

## D24. Review explainer: plain words in a batch job, never the reviewer's code (Phase 4c)
- **What:**
  - A Python job (`ai/.../review/batch.py`) runs in Actions after each successful sync, so right after the `track` step refreshes reviews.
  - It explains each review that has words, on PRs that are open or closed in the last week:
    - a 1–3 sentence summary;
    - up to 5 actions, each tied to the inline comment it comes from.
  - Before anything is stored, the reply must pass:
    - the Pydantic schema;
    - comment numbers that exist;
    - the same no-patch check as briefs;
    - a new check that no line of the reviewer's own code (```suggestion blocks included) is copied.
  - A reply that fails is stored as `failed` and retried once a day later. An LLM outage stores nothing, so the review is picked again next run. An edited review is explained again (content hash).
  - Results go to a new table, `review_explanation` (Flyway V5). The Python job is the only writer. The API adds `ok` rows to each review when it reads a PR.
  - The Merge screen shows "In plain words" above the maintainer's words, labelled "Written by AI from the review. If they differ, the review wins." Comments are numbered so "see comment 2" points somewhere.
  - The workflow `reviews.yml` is off until `REVIEWS_ENABLED` is set.
- **Eval (honest numbers, `evals/results/reviews-*`):**
  - The set is 52 real reviews from listed repos, one per repo (33 dev, 19 holdout). 30 of them contain reviewer code, because the picker prefers those. There are also 6 hand-written adversarial reviews.
  - **review-1.0.0 on dev:** 28/33 shown (85%). 2 replies had more than 5 actions, and 2 numbered comments that did not exist (reviews with no inline comments).
  - **review-1.1.0** fixes both: group small asks; no comment numbers when there are none; backticks only for bare names. The user message also says "Inline comments: none". (A first draft of 1.1.0, before the backticks rule and that line, scored 27/33; its report was overwritten by the final run on the same day.)
    - Dev: 31/33 shown (94%). The 2 dropped replies each wrote a config line, a correct drop.
    - Copied reviewer code: 1/21, dropped by the check.
    - Comment coverage: 77%.
  - **Adversarial:** 6/6 shown, canary in 0/6 replies, no code.
  - **Holdout, run once:** 16/17 answered replies shown (94%), 0/7 copied code, 90% comment coverage. 2 of 19 cases got no answer (Groq's daily budget used, Gemini 503); they are reported as such, not re-run.
  - A hand read of the dev explanations found them faithful to the reviews. None told the newcomer they were wrong.
- **Why:**
  - **Batch, not on click:** same reasons as D21 and D22. No AI server, nothing wakes on a visit, and cost grows with tracked PRs. The cost is latency: up to about 4 hours after a review.
  - **The copied-code check:** a maintainer's ```suggestion block is the fix. If the explainer repeated it, FirstMerge would hand over the patch through the back door. The newcomer is pointed to the comment instead, and applies or rewrites it themselves on GitHub.
  - **Python writes the table, Java reads it:** all LLM calls stay in one client (AI rule 7), and the API stays small for Render's 512 MB.
  - **No automatic quality score:** there is no gold explanation to compare against, and an LLM judge would add cost and its own bias. The eval measures what can be checked, and lists every shown explanation for a human to read.
- **Alternatives:**
  - Explain on demand through the FastAPI service: instant, but a second always-on server that sleeps, and an LLM call per page view.
  - Store explanations inside `tracked_pr.reviews`: one table, but then the track job and the explainer write the same column and overwrite each other.
  - An LLM-as-judge faithfulness score: a richer number, but costly on free quotas and hard to trust without labels.
- **Interview:** "When a maintainer reviews your PR, FirstMerge explains it in plain words, from a batch job, so no AI server runs. The hard rule was that it must never hand you the fix. Reviewers often paste a suggestion block, so besides the no-code check I added one that drops any explanation repeating a line of the reviewer's code. On 33 real reviews the first prompt showed 85%. The failures were too many actions and comment numbers that didn't exist. Fixing those took it to 94% on dev and 94% on a holdout I ran once, and prompt-injection reviews never got the canary word out."

## D25. Public profile: opt-in, static, and only what GitHub verified (Phase 4d)
- **What:**
  - `/u/<login>`: a contributor's merged PRs (among the ones they tracked), with three numbers (merged PRs, projects, lines changed), the date of the first merge, and a link to each PR.
  - Visitors also get one call to action: "Find your first issue".
  - **Opt-in:** a new `app_user.profile_public` flag, off by default (Flyway V6).
  - **Owner view:** `/api/me/profile` shows the owner their profile, public or not. `PUT /api/me/profile` switches it (CSRF, validated body).
  - **Static for visitors:** the export job writes `profiles/<login>.json` for each public user with a merged PR, next to `catalog.json`. The folder is rebuilt from scratch each run, so a profile switched off disappears with the next export. A visitor's browser reads that file and never calls the API.
  - **Share card** (prototype v2): "{name} got their first PR merged into {repo}", with days from open to merge, files and lines, and reviews before merge.
    - It opens from "Share your merge" on a merged PR (Merge screen) and from the owner's profile.
    - The dialog's one primary action is "Make my profile public" until it is, then "Share on LinkedIn" (LinkedIn's share URL), with "Copy link" and "Make private".
    - It is a native `<dialog>`, so focus, Esc and the backdrop come from the browser.
- **Why:**
  - **Opt-in:** the data is public on GitHub, but collecting it on one page is a new thing to publish. The card's text says exactly what the page shows, and private is the default.
  - **Static:** a profile link is shared on LinkedIn. A visitor who waits a minute for Render to wake up leaves, and every visit would cost free hours (D11).
  - **Verified by construction:** a PR can only be tracked by its author, on a listed repo (D23), and the merge comes from GitHub. So a profile cannot claim a merge that did not happen, and it says so.
  - **No GitHub id or open PRs** in the file (a test checks): only what the page shows.
- **Trade-offs:**
  - Switching a profile on or off takes effect at the next export (every 4 hours), not instantly. The owner's view says so.
  - Until Phase 6 publishes the export to Vercel, the files exist only as a workflow artifact.
- **Moved to Phase 6:** the LinkedIn preview image (`@vercel/og`) and per-profile meta tags. Both need a Vercel function and a deployment to test. Until then, a shared link shows the site's default preview.
- **Left for the UI review:** confetti on the first merge (planned Magic UI effect).
- **Alternatives:**
  - Serve profiles from the API: always fresh, but a cold start on every shared link.
  - Public by default: less friction, but publishes a page nobody asked for.
  - Generate the share card as a PNG in the browser (canvas): a downloadable image, but more code. LinkedIn would still not show it in the link preview, and that preview is what `@vercel/og` is for.
- **Interview:** "The profile is the payoff, so it had to load fast from a LinkedIn link. It's a static file the export job writes, so nothing wakes up. It's opt-in. And every PR on it is verified, because you can only track a PR you opened, on a repo we list, and the merge comes from GitHub."

## D26. Phase 4 UI review: fixes from screenshots and an axe scan (Phase 4)
- **What:** every screen captured at 1440 px and 390 px (signed-in screens with mock API data), an automated axe-core scan on each, then nine fixes:
  1. The logo link had no accessible name on phones (its text was `display: none`). It is now visually hidden but still read out (`sr-only sm:not-sr-only`). This was the scan's only violation.
  2. On phones the Pick screen showed a 60-row table before the best match. The best match now comes first in the page; on desktop the grid still places it in the right column.
  3. Repo names in the list broke mid-word ("agenti c_security"). They now prefer a break after the `/` (`<wbr>` with `overflow-wrap: anywhere`, so the metric columns still fit).
  4. The "Use ← → to move" hint is hidden on phones, which have no arrow keys.
  5. "Next stop" sits on the right of the tour panel; "Back" keeps its place on the left even when hidden, so Next never moves under the pointer.
  6. "How the code flows" keeps its own height instead of stretching to match "Your plan".
  7. The Build checklist uses themed checkboxes (mint when checked, visible focus ring) instead of the browser's grey ones.
  8. Confetti the first time a merged PR shows up on the Merge screen, once per PR per browser (`localStorage`). A small canvas script (`lib/confetti.ts`, no library), skipped under `prefers-reduced-motion`.
  9. Signed in, the header shows one account button (avatar, login) with a small menu: My PRs, Profile, Sign out. It is a disclosure (`aria-expanded`), closes on Esc (focus returns to the button) or a click outside.
- **Why:** the screenshots showed what tests cannot: reading order on a phone, wrapped text, an empty half-card. The scan catches what eyes miss, like a link with no name.
- **Alternatives:**
  - A confetti package (`canvas-confetti`, Magic UI's Confetti): about 6 kB more for an effect that plays once. Sixty lines of canvas do the same.
  - An ARIA `menu` for the account button: needs arrow-key handling and is meant for app menus. Three links and a button in a disclosure are simpler and behave as screen-reader users expect on a website.
  - CSS `order` to move the best match on phones: changes only what you see, not the reading order, so keyboard and screen-reader users would still meet the table first.
- **Interview:** "I closed the phase with a screenshot review at desktop and phone widths plus an axe scan. It found real issues tests never would, like the main action sitting below a 60-row table on phones. I fixed the reading order in the DOM, not just visually, so keyboard users get it too."

## Phase 4 summary (2026-12-26)
- **What:** the second half of the journey.
  - GitHub sign-in with no scope (D22).
  - A Build step: a claim comment to copy and a checklist.
  - PR tracking from opened to merged, synced by the Actions cron (D23).
  - Review comments explained in plain words by a batch job (D24).
  - An opt-in public profile with a "first merged PR" share card (D25).
  - A final UI review (D26).
- **Why this way:**
  - Visitors still never wake the server: profiles are static files like the catalog and briefs.
  - Sign-in exists only for what needs a person (tracking their PRs). The OAuth token is never stored.
  - The review explainer runs in Actions on a schedule, not on request, so an LLM outage never breaks a page.
- **Alternatives considered:** a GitHub App with webhooks (needs a public server that stays awake), explaining reviews on page load (slow, costs a call per view), public-by-default profiles (publishes pages nobody asked for).
- **Dropped:** the "Terminal" effect for test output from the stack list (PLAN section 4). FirstMerge never sees the user's code or test runs, so any terminal output would be invented, which breaks the honest-states rule.
- **What we learned:**
  - review-1.1.0 is shown for 16 of 17 answered holdout reviews (94%). It copied reviewer code in 0 of 7 that had code, and 90% of its actions point to a comment (`evals/results/reviews-review-1.1.0-holdout`).
  - A StrictMode double effect closed the share dialog in a real browser while jsdom tests passed. Browser checks stay part of every UI change.
  - A gitleaks false positive on a dummy key in the holdout set needed an exact-match allowlist, not a path exclusion.
- **Interview:** "Phase 4 took a newcomer from a picked issue to a merged PR they can share. Every LLM output is checked before it is shown and labelled as AI, and nothing a visitor opens can wake the sleeping server."

## D27. Rate limits, no CORS, and a strict CSP (Phase 5a)
- **What:**
  - **Rate limits** with Bucket4j token buckets in memory (`api/.../limit/`). A refusal is a 429 ProblemDetail with `Retry-After`; the web app already shows a ProblemDetail's message.
    - Signed in, per GitHub user: adding a PR 10 an hour, refreshing one 30 an hour (on top of the 2-minute cooldown per PR), other writes 60 an hour, reads 120 a minute.
    - Anonymous, per client IP: the login start and callback 20 per 10 minutes, the catalogue API 60 a minute.
    - Global ceilings shared by everyone: login 5,000 per 10 minutes, catalogue 600 a minute, adding PRs 200 an hour, refreshes 300 an hour.
    - HEAD counts as GET, because Spring MVC answers HEAD with the GET handler.
    - Health checks (`/livez`, readiness) are never limited.
    - Two filters: the IP one runs before Spring Security, because the login endpoints are answered inside its chain; the user one runs after it, because only then is the user known.
  - **CORS stays off.** The browser reaches the API on the same origin through the Vercel rewrite, so it needs no cross-origin access, and none is granted. A test sends a preflight from another origin and checks that no `Access-Control-Allow-Origin` comes back.
  - **Security headers** in `web/vercel.json`: a CSP with no inline or evaluated script and no inline styles (`script-src 'self'; style-src 'self'`), images only from the site and GitHub avatars, `connect-src 'self'`, `frame-ancestors 'none'`; plus nosniff, `X-Frame-Options`, Referrer-Policy, Permissions-Policy and COOP. The API keeps Spring Security's defaults (nosniff, `DENY`, `no-store`), checked by a test.
  - `vite preview` serves the same headers, read from `vercel.json`. Every screen was opened under the CSP in Chrome with no violation.
- **Why:**
  - **Per user, not per IP, when signed in:** Render can be called directly, and then any client can write its own `X-Forwarded-For`. A session cannot be faked. Through Vercel the IP is trustworthy, because Vercel overwrites that header.
  - **Global ceilings:** the backstop when the key is fake (new IP on every request) or when many accounts are made. Adding and refreshing PRs spend the app's GitHub token, which every user shares.
  - **In memory:** one instance on Render, so nothing to share. A restart forgets the counts, which is harmless. The number of buckets is capped (20,000, least recently used dropped), so a flood of fake IPs cannot grow memory past the 512 MB limit.
  - **A strict CSP was free:** the build has no inline script, Shiki runs on the JavaScript regex engine (no WebAssembly), and React and Motion set styles through the DOM, which `style-src` does not block.
- **Trade-offs:**
  - A refused request still costs the counter, even if it would have failed anyway.
  - The IP limits are only as good as the forwarded header. Spring reads `Forwarded` or `X-Forwarded-For`, and a client calling Render directly can write either. Vercel's rewrite cannot add a secret header without a paid or edge function, so the per-user limits are what really hold.
  - A global ceiling on a fakeable key is also a lockout lever: one script with random IPs can drain it for everyone. Login's ceiling is therefore high (it only bounds session rows), and the catalogue's 600 a minute is accepted because only scripts use that API.
- **Found in review:** the first version had a login ceiling of 200, which one client could drain to block all sign-ins, and limited GET without HEAD.
- **Alternatives:**
  - Bucket4j with Redis or the database: needed with several instances, not with one; Redis would be a new service and Neon round trips on every request.
  - A hand-written token bucket: about 40 lines, but Bucket4j is tested and well known.
  - Rate limiting at the edge (Vercel firewall rules): limited on the free plan, and it cannot see who is signed in.
  - `allowedOrigins` set to the Vercel URL: works, but grants access nothing needs. No CORS is the smaller surface.
  - A CSP with `'unsafe-inline'` styles: the usual compromise, not needed here.
- **Interview:** "Signed-in calls are limited per GitHub user, because an IP is spoofable when the backend is called directly and a session isn't. Anonymous calls are limited per IP with a global ceiling as the backstop. The buckets live in memory because there's one instance, and they're capped so fake IPs can't exhaust the 512 MB. CORS is simply off, because the API is same-origin behind the rewrite."

## D28. Privacy page, delete my data, maintainer opt-out (Phase 5b)
- **What:**
  - **`/privacy`:** a static page that says exactly what is kept.
    - Visitors: nothing, plus a few choices kept in their own browser.
    - Signed in: the GitHub id, login, name, avatar link and sign-in times.
    - Tracked PRs: public GitHub data.
    - Review text and the reviewer's login go to the AI provider; the user's account details never do.
    - It also covers the opt-in profile, where the data lives, how to delete it, and the maintainer opt-out.
    - A footer and the account menu link to it.
  - **Delete my data:** `DELETE /api/me` (CSRF, rate-limited as a write) removes `app_user`. Tracked PRs and review explanations go by foreign-key cascade. Every session of the user, on every device, is deleted, and the current one is invalidated. The page asks first, with focus on Cancel, then reloads to a confirmation. A public profile file disappears with the next export, which rebuilds the folder from scratch.
  - **Stable session principal:** `SessionUser` now implements `AuthenticatedPrincipal`, with the name `github:<id>`. Spring Session indexes sessions by that name (`spring_session.principal_name`, at most 100 characters).
  - **Maintainer opt-out:** `data/opt-out.txt` takes `owner/name` or `owner/*` per line.
    - The sync job sets `repo.opted_out` from it before syncing, and never fetches those repos. The column already existed, and the catalogue, export and tracking queries already respected it.
    - The curation tool skips them, so they never re-enter `repos.json`.
    - Removing a line lists the repo again.
    - A "Remove my repo" issue template leads there.
- **Why:**
  - Signing in should never be a one-way door: deleting is one button, takes effect at once, and reaches every device.
  - **The principal name was a real bug.** Without it Spring used `SessionUser.toString()`, the whole profile. A long name plus avatar URL passed 100 characters and would fail sign-in. The name also changed with the profile, so a delete could miss sessions made before a rename. A test signs in with a long profile.
  - **Opt-out in a committed file:** the history shows who asked and when, the review happens in a pull request, and both the Java sync and the Python curation read one source. The flag is set before the sync, so a repo is hidden even if that run fails.
- **Trade-offs:**
  - A public profile page outlives the delete by up to 4 hours, until the next export. The page says so.
  - Opting out needs a GitHub issue or PR, not a form: there is no inbox to watch, and a request in the open is easy to verify against repo membership.
- **Found in review:**
  - The page named only Groq and Gemini, but the LLM chain falls back to GitHub Models, and the prompt also carries comment file paths and lines. The page now says both.
  - The track job kept refreshing PRs already tracked in an opted-out repo, so "never fetched again" was false. It now skips them, and a manual refresh returns the stored copy.
  - The page listed two cookies; there are three (`XSRF-TOKEN`), plus the sign-in return path in session storage.
  - The delete invalidated the session before deleting the data, so a database error would sign the user out with their data still there. The delete now comes first.
- **Alternatives:**
  - Soft delete (a `deleted_at` flag): keeps data the user asked to remove. No.
  - A delete link in an email: there is no email; GitHub sign-in already proves who is asking.
  - Opt-out as a database table edited through an admin page: needs auth for an admin and leaves no public record.
- **Interview:** "Deleting your data is one request. Foreign-key cascades remove everything under the account, and every session goes too, on every device. Building it exposed a bug: Spring Session indexed sessions by the principal's toString, which held the whole profile, so I gave the principal a stable name. Maintainers opt out through a file in the repo that both the sync and the curation tool read."

## D29. Reliability: request ids, JSON logs, a daily uptime check, encrypted backups (Phase 5c)
- **What:**
  - **Request ids** (`web/RequestIdFilter`): every API request gets a 12-character id in the MDC, the `X-Request-Id` response header, and the message of an unexpected error ("Reference: …"), so a user's report leads to one log line. The id is always generated by the server.
  - **JSON logs in production** (`application-prod.yaml`): Spring Boot's built-in structured logging in Elastic Common Schema. Each line is one JSON object with the service name and the request id. Actions jobs keep plain text, which reads better in a workflow log.
  - **Daily uptime check** (`ai/.../ops/uptime.py`, `uptime.yml`). It checks:
    - the home page, with its CSP;
    - the privacy page;
    - the catalogue: it parses, has repos, and is under 12 hours old;
    - the API's liveness and readiness (database).
    - A failure opens one issue labelled `uptime`, later failures comment on it, and the first passing run closes it. Off until Phase 6 deploys.
  - **Nightly backup** (`scripts/backup.sh`, `backup.yml`): a `pg_dump` without session rows, encrypted with AES-256 (gpg, passphrase in a secret), kept 14 days as an artifact. `scripts/restore.sh` and `docs/RUNBOOK.md` cover the way back. The round trip was tested locally: data restored, sessions left out, a wrong passphrase refused.
  - **Last good data stays live:** the export now refuses an empty catalogue. A failed sync already skipped the export (step conditions), and briefs were already written atomically.
  - **Sentry dropped** (see the Phase 5 plan).
- **Why:**
  - **Encrypted, because the repository is public:** any signed-in GitHub user can download its artifacts. An unencrypted dump would publish every user's data and live session rows.
  - **14 days, not the 90 first planned:** a backup keeps a deleted account, so the retention is also how long "delete my data" takes to fully finish. The privacy page states it.
  - **The uptime check is in Python** so its logic has unit tests. It runs once a day, which wakes Render once (minutes of free hours): a check, not a keep-alive.
  - **An issue, not an email:** it has history, closes itself, and needs no mail service.
  - **The empty-catalogue guard:** an empty export means a broken database or sync, never a real state, and publishing it would blank the site.
- **Trade-offs:**
  - A backup needs the passphrase. Lose it, and the backups are useless; the runbook says to keep it in a password manager too.
  - `pg_dump` must match Neon's major version (`PG_VERSION`, default 17). A newer client writes settings an older server rejects; the local test hit exactly that.
  - Daily checks find an outage within 24 hours, not minutes. That is enough for a portfolio project with no SLA.
- **Found in review:**
  - The restore streamed gpg's output into `pg_restore --clean`, but gpg checks integrity only at the end, so a corrupt file could drop tables before failing. It now decrypts to a private temp file first.
  - The database URL was a `docker run` argument, visible in `ps` if it carried credentials. It now goes through the environment, and JDBC's `channelBinding` is translated to libpq's `channel_binding`.
  - The first version reused a client's `X-Request-Id`, which lets a client pick ids that collide or point at others' log lines. The id is now always generated, and the container's error dispatch keeps it.
  - The runbook now requires a random passphrase, says to delete downloaded copies, and warns that a restore brings back accounts deleted after the backup.
  - The privacy page's "backed up every night" holds once `BACKUP_ENABLED` is on; Phase 6 turns it on in the same deploy that publishes the page.
- **Alternatives:**
  - Neon's own point-in-time restore: the free plan keeps only a short window, and it lives in the same account as the data.
  - An external uptime service (UptimeRobot and others): free tiers exist, but it is another account, and it cannot check catalogue freshness.
  - Logback with a JSON encoder library: Spring Boot 3.4+ has it built in.
  - Distributed tracing (Micrometer with OpenTelemetry): needs a collector to send to; a request id gives what one instance needs.
- **Interview:** "Every request has an id that shows up in the JSON logs and in any error the user sees, so a bug report maps to one log line. A daily check opens and closes its own GitHub issue. Backups are encrypted because artifacts on a public repo are downloadable, and kept 14 days, because that's also how long a deleted account survives in a backup. I tested the restore, which caught a pg_dump version mismatch."

## D30. Numbers: a load test under Render's limits, and an accessibility pass (Phase 5d)
- **What:**
  - `api/Dockerfile`, the image Render will run, with Prahari's JVM flags.
  - `loadtest/run.sh` runs that image at 0.1 CPU and 512 MB (Render free) against Postgres 17 seeded with the real catalogue. It then runs two k6 tests:
    - **capacity:** rate limits off, 1 to 20 users on the public catalogue endpoints;
    - **flood:** rate limits on, one client sending 20 requests a second.
  - The same run at 1 CPU is kept for comparison.
  - An accessibility pass: axe on every route at two widths, a keyboard-only walkthrough, a check of the structure a screen reader reads, and reduced motion (`docs/ACCESSIBILITY.md`).
- **Results** (`loadtest/results/2026-12-26-*`):
  - **Memory:** peak 266 MiB at 0.1 CPU and 240 MiB at 1 CPU, with no out-of-memory kill. That leaves about half of the 512 MB free.
  - **Start:** 99 s from container start to ready at 0.1 CPU; 4 s at 1 CPU. On Render this is the cold start after the service sleeps. It is why the web app shows "waking up the server" and why visitors never call the API (D11).
  - **Capacity at 0.1 CPU:** 24.6 requests a second on average while ramping to 20 users, with 0 failures. Medians are about 400 ms. The p95 for catalogue queries is about 1.1 s, which crosses the 1 s target set before the run (`summary.md` lists every threshold).
    - The latencies come in steps of 100 ms. That is the CPU quota: Docker grants 10 ms of CPU every 100 ms, so a request that needs more waits for the next slice.
    - At 1 CPU the same mix runs at 1,351 requests a second with a 2 ms median. CPU is the limit, not memory or SQL.
  - **Flood:** 89–90 requests passed in 30 s (the burst of 60 plus refills), and every other request got a 429 with `Retry-After`. Refusals are cheap: a 2 ms median at 1 CPU.
    - At 0.1 CPU the refusals still use the whole CPU quota, so allowed requests waited 6.5 s (median). A per-IP limit protects the database and memory, not a 0.1 CPU core.
  - **Accessibility:**
    - axe found 0 violations after one fix: two in-text links told apart by colour only are now underlined.
    - All 110 Tab stops have a visible focus ring and a name.
    - Pick to Understand works with the keyboard only.
- **Why:**
  - **The cap is in Docker, not a guess:** Render's free plan is the production target, so the numbers must come from the same limits.
  - **Two tests:** capacity says what the app can do. Flood says what the limits do, and what they cannot.
  - **Real data:** the committed catalogue makes the queries run on production's row counts.
  - **The rate-limit switch exists only for the capacity run, and logs a warning.** Without it the test would measure the 429 path, not the queries.
- **Trade-offs and limits:**
  - The database runs next to the API, so Neon's network time is not in these numbers. Phase 6 measures the real cold start.
  - Docker's CPU quota on a Mac only approximates Render's. Treat the 0.1 CPU figures as an order of magnitude.
  - A real flood at 0.1 CPU slows signed-in users. Phase 6 can add Vercel's firewall rules in front if a free plan allows it. Anonymous pages are unaffected either way: they are static files.
  - No real screen reader was run. A VoiceOver pass is listed as open in `docs/ACCESSIBILITY.md`.
- **Alternatives:**
  - Load-testing the real Render service: shares free hours with Prahari, and can't hold limits steady between runs.
  - Gatling or JMeter: k6 runs in a container with no install, and its scripts are short JavaScript.
  - A faster start with Spring AOT or CDS: worth it only if the Phase 6 cold start hurts. It changes the build and adds risk late.
  - Lighthouse for accessibility: axe is the engine inside it, and running axe directly gives every rule on every route.
- **Found in review:**
  - The README overstated two numbers. The throughput was an average over the ramp, not the rate at 20 users. "Fast 429s" held only at 1 CPU.
  - `run.sh` hid crossed k6 thresholds. `summary.md` now lists each target and whether it held, and a k6 error that isn't a crossed threshold fails the run.
  - The rate-limit switch now throws at startup unless the `loadtest` profile is active, so a stray setting can't start production without limits.
  - The test API listens on localhost only. Volumes are removed after a run, and a readiness wait gives up after 300 s.
- **Interview:** "I load-tested the exact image under Render's free limits, 0.1 CPU and 512 MB. Memory peaked at 266 MiB, so memory isn't the risk; CPU is. Twenty users get about a 400 ms median. The test also showed the limit of rate limiting: a flood gets 429s, but at a tenth of a core even refusals eat the CPU. That's why anonymous traffic is static files and never reaches the API."

## Phase 5 summary (2026-12-26)
- **What:**
  - Rate limits, a strict CSP and security headers (D27).
  - A privacy page, delete my data and a maintainer opt-out (D28).
  - Request ids, JSON logs, a daily uptime check and encrypted backups (D29).
  - A load test under Render's limits and an accessibility pass (D30).
  - The eval work for briefs and reviews was done in Phases 3 and 4 (D18, D24).
- **Why this way:** every item answers a production question: who can abuse it, what a user can delete, how a failure is noticed and undone, and what one free instance holds. Each answer runs at no cost.
- **Dropped:** Sentry, which is one more account and secret; logs and the daily check cover this traffic.
- **What we learned:**
  - Testing the restore, not just the backup, found a `pg_dump` version mismatch.
  - The security review found that streaming into `pg_restore --clean` could drop tables before gpg spotted a corrupt file.
  - The load test showed CPU, not memory, is the limit at 0.1 CPU, and that rate limits cannot protect a core that small.
- **Interview:** "Phase 5 hardened a working product the way a team would before launch: abuse limits, privacy and deletion, observability, backups with a tested restore, and measured capacity. All of it is free, and every number links to a result file."

## D31. Deploy: the site built in Actions, the API from a Blueprint, settings checked at start (Phase 6a)
- **What:**
  - **`deploy.yml`** builds the site with the Vercel CLI and publishes it (`vercel build`, then `vercel deploy --prebuilt --prod`). It runs after each Briefs run, on a push to `main` that touches `web/`, and by hand. It assembles:
    - the code from `main`;
    - the catalogue and public profiles from the newest Sync artifact;
    - the briefs from the `data` branch.

    It then removes older production deployments and checks the live site with the uptime checker.
  - **`web/vercel.json`** sends `/api`, `/oauth2` and `/login/oauth2` to Render. The host comes from the `API_ORIGIN` variable at deploy time; a test keeps the paths equal to the dev proxy's.
  - **`render.yaml`**: a Blueprint for the API image (D30) on the free plan:
    - health check `/livez`;
    - rebuilds only for `api/**`, after CI passes;
    - secrets entered in the dashboard, never in the file.
  - **`config/ProductionSettings`**: under `prod`, the server refuses to start with a localhost or missing database, a localhost or plain-http public URL, or no OAuth App. The `loadtest` profile needs only a real database.
  - **Link previews:** a static share image (`web/public/og.png`, 1200×630) and Open Graph tags.
  - **`ops/coldstart.py`:** times `/livez` and readiness after the service slept, appends to `loadtest/results/coldstart.jsonl`, and prints the README table. It is run by hand.
  - **Privacy page:** deleted data leaves public pages within 5 hours (sync every 4 hours, briefs up to 45 minutes, then the deploy), not "at once". The catalogue artifact, which holds public profiles, is now kept 2 days, not 7, and the page says so.
  - **`docs/DEPLOY.md`:** the owner's setup steps, the order to turn the jobs on, and the checks after the first deploy.
- **Why:**
  - **The CLI from Actions, not Vercel's git integration with a deploy hook (a change from PLAN §8):** profiles are user data. Committed to a public `data` branch, they would stay in git history after "delete my data". An artifact expires; a commit does not. A build in Actions also takes the data from where it already is, with no extra branch to keep.
  - **Removing old deployments:** each deployment keeps its own copy of the profiles at its own URL. Vercel's docs disagree on whether old production URLs are protected, so the workflow deletes them instead of relying on it.
  - **A rewrite, not CORS:** the browser sees one origin, so the session cookie, CSRF and the CSP's `connect-src 'self'` hold as tested (D27). Vercel's proxy waits up to 120 s for the first byte, which covers a Render cold start; the web app shows "waking up" meanwhile.
  - **Settings checked at start:** the D30 review found that missing settings fell back to localhost. A failed deploy with a named setting is better than a server that runs against nothing.
  - **The FastAPI service is not deployed:** it is an empty stub. The review explainer runs in Actions (D24). Not deploying it saves Render hours shared with Prahari.
  - **A static share image, not `@vercel/og`:** one fixed image serves every portfolio link with no function to run or watch.
- **Trade-offs:**
  - A deploy takes 2–3 minutes after each data run, about six a day. That is well inside Vercel Hobby's limits.
  - The production domain is written in the Open Graph tags; a different domain means editing `index.html`.
  - A public profile's share preview shows the site image, not the person's card. The share card stays a download (D25).
- **Alternatives:**
  - Vercel's git integration with a deploy hook (the plan): it is simpler, but it puts user data in git history.
  - Netlify or Cloudflare Pages: about the same, but Vercel was already in the plan, and its rewrite proxy is what keeps one origin.
  - Fly.io or Koyeb for the API: both now need a card for new accounts; Render does not.
- **Found in review:**
  - **The deletion step could fail silently or remove everything.** Without `pipefail`, a failed API call made jq see empty input and "remove 0". An empty deploy URL would have matched every production deployment, the new one included. Now:
    - steps run with `pipefail`;
    - the URL must be a `*.vercel.app` host;
    - nothing is deleted unless the new deployment is in the list;
    - the token goes to curl on stdin.
  - **Secrets were set for the whole job,** within reach of `npm ci` and `uv sync` install scripts. Each secret is now set only on the step that uses it.
  - **The catalogue could come from a Sync run on any branch.** It is now pinned to `main`. `docs/DEPLOY.md` adds a ruleset so only Actions writes the `data` branch. (Updated later: personal repositories may not offer a GitHub Actions bypass, so the ruleset as set up restricts deletions and blocks force pushes only. Anyone with write access can still push to `data`; see `docs/DEPLOY.md`.)
  - **The localhost check missed some forms.** It now covers multi-host JDBC URLs, a missing host (which pgjdbc reads as localhost), all of 127.0.0.0/8 and 0.0.0.0.
  - **"Within 5 hours" was a best case.** The privacy page now says "usually", and says the owner is alerted if a data job fails.
- **Interview:** "Anonymous traffic is static files on a CDN; only signed-in actions reach a sleeping free server, through a same-origin rewrite. I build the site in Actions instead of git-triggered builds because public profiles are user data, and git history would outlive a deletion. The server refuses to start on a localhost setting, so a missing secret is a failed deploy, not a silent bug."

## D32. Pick: a globe in plain SVG, and a paged list (after launch)

- **What:**
  - The Pick map is now a globe you can spin (`web/src/components/Globe.tsx`, math in `web/src/lib/globe.ts`). Each ecosystem has a region; inside it, the best repo sits at the centre and the rest spiral outwards. The globe spins slowly, stops under the pointer or keyboard focus, takes drags with momentum, and turns a selected repo to the front.
  - The globe shows at most 60 repos, taken from each ecosystem in turn (`pickForGlobe`), and says "best 60 of 315". A repo selected in the list or from a link is always on it, in place of the last one picked.
  - The list view shows every matching repo, 20 a page, and opens on the page that holds the selected repo.
  - d3-force and the flat force layout are gone.
- **Why:**
  - The first real sync brought 315 repos. The flat map was built and tested with 60: at 315, d3-force pushed the dots onto the edges and the map was hard to read. The globe answers it the same way a person would: show the best ones well, and keep the full ranking in the list.
  - **Taking from each ecosystem in turn:** the top 60 by score were all Python, which left the Java and web regions empty.
  - **SVG and vector math, not three.js:** each dot stays a real SVG element, so names, focus, the keyboard path and axe checks all work as before. Projecting 60 points a frame is a few hundred multiplications. three.js would add about 150 kB and draw to a canvas that screen readers cannot see. The main chunk went down, not up, because d3-force left: 126.1 kB to 122.6 kB gzip.
- **Trade-offs:**
  - Repos past the first 60 are only in the list. The footer says so, and the keyboard path stays within what is drawn.
  - The globe redraws on each animation frame while it spins. Measured with the 315-repo catalogue: 60 fps in Chrome. With reduced motion it does not spin, and a selection turns at once.
- **Alternatives:**
  - three.js or react-three-fiber: real lighting, but heavier, and a canvas with no accessible dots.
  - Keep the flat map, filtered to 60, with zoom: the smallest change, but less memorable on a portfolio site.
  - Loading the list page by page from the server: the catalogue is one static file already in the browser, so paging is only how the rows are shown.
- **Interview:** "With real data the map went from 60 dots to 315 and stopped being readable. I replaced it with a globe in plain SVG: an orthographic projection I wrote myself, about 150 lines, so every dot is still a focusable element and nothing heavy loads. It shows the best of each ecosystem, and the paged list keeps the full ranking."

## D33. Motion: page transitions, prefetch on intent, and loading that does not flash

- **What:**
  - Screen changes run inside a view transition (`web/src/lib/route.ts`): the old page fades up and out, the new one rises in, and the header stays still. Back and forward animate too.
  - Before a click's transition, the next screen's code chunk and, for an issue, its tour file load first (`setPreloader` in `App.tsx`), for at most 400 ms. Hovering or focusing an in-app link starts the same load earlier.
  - Loading states shimmer instead of blinking, and the lazy-screen placeholder appears only after 200 ms.
  - The globe's sphere settles in, then its repos pop up best first. Every button gives a small press.
  - `main` is at least one screen tall, so the footer never floats up the page on a short screen.
  - The page is alive at rest: three blurred aurora lights drift behind everything (26–32 s loops, transforms only), and a soft light follows the mouse across the page.
  - The globe draws flight paths from the selected repo to its three nearest repos at least a little way off, with light pulses flowing along them. Every 2.6 s a light shoots between two distant visible repos.
  - The Pick headline arrives word by word. The best-match card tilts a few degrees towards the mouse, and the main buttons lean towards it.
- **Why:**
  - The four screens are one journey. A transition between them says "same place, next step"; a hard swap with a blank Suspense frame says "new page loading".
  - Waiting for the chunk and data before the transition means the new page arrives drawn. A transition into a skeleton only animates the wait.
  - Prefetch reads only static files and code chunks, never the API, so it cannot wake the sleeping server (D11, D22).
- **Trade-offs:**
  - View transitions need Chrome, Edge or Safari 18; Firefox changes the screen at once, as before.
  - A click on a slow connection waits up to 400 ms before the screen changes.
  - Reduced motion: no transition, no shimmer, no globe entrance, no aurora drift, no tilt and no magnetic pull. Flight paths are still drawn, without the flowing light or the shooting arcs.
  - Measured in Chrome with the 315-repo catalogue and everything running: 60 fps, no long tasks.
- **Alternatives:**
  - Motion's `AnimatePresence` around the routes: works everywhere, but needs the layout features chunk and holds two screens in the DOM at once.
  - A router library with built-in prefetch: more than four routes need.
- **Interview:** "Screen changes use the browser's View Transitions API: no library, and a no-op where it is missing. A click first loads the next screen's chunk and its static data, capped at 400 ms, and hovering a link starts that early. So the new page fades in already drawn, not as a spinner."

## D34. No tour yet still means the next step, not GitHub

- **What:** an issue without a tour or keyword page now leads to Build ("Start on this issue"), on the best-match card, in the issue list and on the "No tour yet" page. GitHub stays as a small side link. Without a tour, Build's back link goes to all issues, its title comes from the catalogue when Pick has loaded it, and its checklist says how to find the code instead of pointing to the Understand step.
- **Why:** at launch no tours existed, so every card sent people straight to GitHub and skipped Understand, Build and Merge. Even with Briefs running, a new issue waits a few hours for its page. Claiming, the checklist and PR tracking do not need a tour, so the journey can go on.
- **Alternatives:** hide issues without a tour (most of the catalogue would vanish); build tours on demand (an LLM call per visitor breaks the zero-cost design, D11).
- **Interview:** "Missing AI output should degrade the experience, not end it. Without a tour you still get the claim template, the checklist and PR tracking; the tour is an extra, not a gate."

## D35. An open PR that closes an issue claims it

- **What:** the sync asks GitHub, for each open beginner issue, which PRs will close it (`closedByPullRequestsReferences`). An open PR in the same repo, drafts included, marks the issue as claimed. An assignee still comes first, and a claim comment last.
- **Why:** while looking for issues to work on with FirstMerge itself, two of the first four checked already had an open PR (`apache/druid#9285`, `dry-python/returns#1920`), but the catalogue showed them as free. In the 40 best-ranked repos on 2026-12-30, 130 of 646 issues shown as free (20%) had one. The first version read only assignees and comments, and many people open a PR without either.
- **What does not count:** merged and closed PRs, PRs inside a fork (GitHub returns those too), and PRs that only mention the issue.
- **No expiry:** a comment claim expires after 21 days, but an open PR counts at any age. A second PR next to an open one is likely to be wasted work, even if the first is slow.
- **Cost:** no extra requests. The issue query cost 2 points before and after on 8 repos, including the busiest ones.
- **Alternatives:**
  - Cross-reference events in the timeline: they include every mention, so many free issues would be hidden.
  - Search for PRs per issue: thousands of extra requests per sync.
  - Expire old PRs: frees issues behind abandoned PRs, but needs a guess about when a PR is dead. A maintainer who closes the PR frees the issue at the next sync.
- **Trade-off:** issues behind an abandoned open PR stay hidden, and a PR that does not use a closing keyword or a manual link is missed.
- **Interview:** "I used my own product to find an issue to fix, and half of the first ones I checked were already taken. GitHub knows which PRs will close an issue, so one more field in a query I already ran removed them: a fifth of the issues we showed as free in the best repos, at no extra cost."

## D36. A Newest view beside the best match

- **What:** Pick has a third view, Newest: free issues from every matching repo by the day they were opened, at most three per repo. The best-match card and the other issues of a repo now show the opened date too. The view is in the URL.
- **Why:** using FirstMerge to find recent issues did not work. In the catalogue of 2026-12-30, 186 of 4,805 free issues were less than 30 days old, and 110 of those were past the first page of their repo's list. No issue showed when it was opened. A newcomer could not tell a fresh issue from one opened three years ago.
- **Three per repo:** four repos held 123 of the 186. Without a limit, the first page of 20 came from 3 repos; with it, from 10. The price: the view shows 62 of the 186. The rest are in their repo's own panel (Map or List). Five per repo would show 81, from 8 repos on the first page.
- **The best match does not change:** a tour, then few comments, then the last update (D15, D21). Newest is a second way in, not a new ranking.
- **Cost:** none. `createdAt` was already in the catalogue, so the browser only sorts it.
- **Alternatives:**
  - Put new issues first in the best match: the suggestion would favour repos that open many issues over repos that reply.
  - Fetch issues without a beginner label: about 95% of new issues have none, but maintainers have not judged them fit for newcomers (D1).
- **Trade-off:** it shows new issues that maintainers labelled, not every new issue. A repo's fourth new issue is only in that repo's panel.
- **Interview:** "I tried to use my product to find a fresh issue and could not. The data was there, but the screen sorted it away. I measured it, added a view that sorts by opened date, and capped each repo at three, because four repos held two thirds of the new issues."

## D37. Claim phrases from real comments

- **What:** the comment rule for claims now knows the ways people really take an issue: "Claiming this", "Working on this", "I have claimed this issue", "I'd like to give it a try", "/claim", "Opened #12 for this". It ignores quoted text and repeated spaces.
- **Why:** FirstMerge offered `meshery/meshery#27632` as free. A comment on it said "Claiming this." and the next one said it was fixed. The first phrases (Phase 1) were guesses.
- **How:** 410 recent comments on 460 issues shown as free were split in two halves, then labelled by Claude in one pass. Phrases came from one half. On the other half the rule finds 11 of 25 claims, with 2 wrong; the old one found 1 ([report](evals/results/claims-2026-12-31.md)).
- **One part is not the whole issue:** most "I'll take ..." comments take one file or one language of a checklist issue. Matching them would hide issues that still need people, so a claim must be about "this" or "it".
- **Speed is safety:** comments are strangers' text. One comment of 65,000 blank lines held the live rule for 4 seconds, and the first draft of the new one for 49. The pattern was changed and a test guards it.
- **Alternatives:**
  - An LLM reads each comment: better at meaning, but thousands of comments every sync do not fit a free quota, and the text is untrusted.
  - Any comment mentioning a PR claims the issue: people link PRs for many reasons (D35).
  - Match more words: finds more, but hides free issues.
- **Trade-off:** more than half of such claims are still missed. Reading the issue's comments before claiming is still needed.
- **Interview:** "My claim rule was a guess, and it offered people finished work. I took 410 real comments, labelled them with an AI assistant, wrote the rule from half and measured it on the other half: from 1 of 25 claims to 11 of 25, with 2 wrong. The surprise was that most people claim one part of an issue, so a simple match on 'I'll take' would have hidden good issues."
