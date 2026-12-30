# Key design decisions and trade-offs

This is a short, grouped summary of the decisions that shape FirstMerge. Each row links to its full entry in [DECISIONS.md](../../DECISIONS.md), which records the alternatives, what review found, and how to explain the choice in an interview. Read [HLD.md](HLD.md) first for the system picture.

Rule for new work: any change that alters architecture or AI behaviour adds a new entry to `DECISIONS.md` (what, why, alternatives, interview answer) and, if it changes a row here, updates this page.

## Contents

1. [Product shape](#1-product-shape)
2. [Architecture and hosting](#2-architecture-and-hosting)
3. [Data platform](#3-data-platform)
4. [AI pipeline](#4-ai-pipeline)
5. [Web app](#5-web-app)
6. [Accounts, privacy and security](#6-accounts-privacy-and-security)
7. [Operations](#7-operations)
8. [Decisions that changed the plan](#8-decisions-that-changed-the-plan)
9. [Known trade-offs we accept](#9-known-trade-offs-we-accept)

## 1. Product shape

| Decision | Why | Main alternative rejected | Entry |
|---|---|---|---|
| Use existing labelled issues only | Generated issues would add to maintainers' load | Scanning repos for bugs to file | [D1](../../DECISIONS.md#d1-use-existing-issues-never-generate-issues) |
| A curated list of about 315 repos | Quality over coverage; health data; predictable API use | Live search across GitHub (1,000-result cap, dead repos) | [D2](../../DECISIONS.md#d2-curated-repo-list-not-all-of-github) |
| Explain, never write the patch | Maintainers reject AI PRs; the learning must be the user's | Generating the fix | [D3](../../DECISIONS.md#d3-explain-never-write-the-patch) |
| Open first, sign in only to track | A recruiter must see value in seconds | Login wall | [D5](../../DECISIONS.md#d5-open-first-login-only-to-track) |
| Every issue gets a next step; no tour still leads to Build | Missing AI output should degrade the journey, not end it | Hide issues without tours | [D21](../../DECISIONS.md#d21-every-issue-gets-an-understand-page-tour-first-best-match-keyword-pages-no-on-demand-tours), [D34](../../DECISIONS.md#d34-no-tour-yet-still-means-the-next-step-not-github) |

## 2. Architecture and hosting

| Decision | Why | Main alternative rejected | Entry |
|---|---|---|---|
| Static read path: visitors read JSON from a CDN | Render free sleeps and starts in one to two minutes; data changes only every 4 hours | Keep-alive pings (burn shared free hours) | [D11](../../DECISIONS.md#d11-static-read-path-for-anonymous-users) |
| One jar, two entry points: web server and job mode | Sync takes minutes to hours; Actions minutes are free; no second codebase | `@Scheduled` inside the API; a separate Python sync | [D13](../../DECISIONS.md#d13-the-sync-runs-as-a-job-in-github-actions-not-inside-the-web-server) |
| Java for the platform, Python for AI | Each ecosystem where it is strongest | One Spring Boot service with Spring AI | [D4](../../DECISIONS.md#d4-two-services-spring-boot-platform--fastapi-ai) |
| AI as batch jobs in Actions, not a live service | No AI server to keep awake; cost grows with issues, not visitors | Generate on click; an always-on FastAPI service | [D9](../../DECISIONS.md#d9-precompute-briefs-in-a-batch-job), [D24](../../DECISIONS.md#d24-review-explainer-plain-words-in-a-batch-job-never-the-reviewers-code-phase-4c) |
| Site built in Actions with the Vercel CLI | Profiles are user data; git history would outlive a deletion | Vercel's git integration with a deploy hook | [D31](../../DECISIONS.md#d31-deploy-the-site-built-in-actions-the-api-from-a-blueprint-settings-checked-at-start-phase-6a) |
| Same-origin rewrite to the API, no CORS | First-party cookies, CSRF and `connect-src 'self'` all hold | CORS with cross-site cookies (blocked by browsers) | [D27](../../DECISIONS.md#d27-rate-limits-no-cors-and-a-strict-csp-phase-5a), [D31](../../DECISIONS.md#d31-deploy-the-site-built-in-actions-the-api-from-a-blueprint-settings-checked-at-start-phase-6a) |

**Note on D8 (all LLM calls through Prahari):** this was the original plan. The built system instead uses one in-repo LLM client with its own chain, budgets and fallback ([D12](../../DECISIONS.md#d12-llm-provider-chain-with-a-local-fallback), [D17](../../DECISIONS.md#d17-brief-pipeline-v1-one-validated-llm-call-over-bm25-candidates)), because the AI runs in Actions with no server to route through.

## 3. Data platform

| Decision | Why | Main alternative rejected | Entry |
|---|---|---|---|
| Health score from our own PR history | Stars measure popularity; GitHub's `authorAssociation` shows today's status, not the status when the PR was opened (proved by a spike) | `FIRST_TIME_CONTRIBUTOR` alone | [D6](../../DECISIONS.md#d6-health-score-from-real-pr-history-not-stars) |
| Laplace-smoothed merge rate, minimum sample, unanswered PRs counted | One lucky PR must not read as 100%; ignoring silence flatters slow repos | Raw rates | [Phase 1 summary](../../DECISIONS.md#phase-1-summary-2026-12-23) |
| Curation gates for age, stars and distinct authors | The first ranking was gamed by young repos with suspiciously perfect numbers | No gates | [Phase 0 summary](../../DECISIONS.md#phase-0-summary-2026-12-23) |
| One versioned static catalogue file | One CDN request; instant client filtering; strict schema version | One file per stack; calling the API | [D14](../../DECISIONS.md#d14-one-static-catalogue-file-written-by-an-export-job) |
| Export refuses an empty catalogue | An empty export means a broken run, never a real state | Publish whatever the run produced | [D29](../../DECISIONS.md#d29-reliability-request-ids-json-logs-a-daily-uptime-check-encrypted-backups-phase-5c) |
| Polling, not webhooks, for PR tracking | Webhooks need a GitHub App on repos we do not own and an awake server | GitHub App with webhooks | [D23](../../DECISIONS.md#d23-build-and-merge-the-user-writes-the-fix-firstmerge-follows-the-pr-phase-4b) |

## 4. AI pipeline

| Decision | Why | Main alternative rejected | Entry |
|---|---|---|---|
| Build the eval set before any prompt | Prompt changes must be judged by a number, not by eye | Judge outputs by reading them | [D16](../../DECISIONS.md#d16-the-brief-eval-set-real-fixed-beginner-issues-judged-before-any-llm-exists) |
| No leakage: snapshot at the fix PR's base commit; split by repo; holdout run once | Otherwise the answer is in the code the model sees | Merge commit's parent (leaks for rebase merges) | [D10](../../DECISIONS.md#d10-evals-without-leakage), [D16](../../DECISIONS.md#d16-the-brief-eval-set-real-fixed-beginner-issues-judged-before-any-llm-exists) |
| BM25 candidates, outlines only, one LLM call | Fits free per-minute limits; every citable line was shown. `brief-1.1.0` shows 20 non-test files, each as 12 definition lines plus 4 lines that match the issue | Whole files (5–20x tokens); two calls | [D17](../../DECISIONS.md#d17-brief-pipeline-v1-one-validated-llm-call-over-bm25-candidates) |
| Strict validator: drop the whole brief on any failure | A wrong pointer or a patch is worse than no tour | Repair or partially show | [D17](../../DECISIONS.md#d17-brief-pipeline-v1-one-validated-llm-call-over-bm25-candidates) |
| Fix retrieval, not the validator, when the first prompt lost to BM25 | Logs showed the model was starved of the right file | Loosen the citation check | [D18](../../DECISIONS.md#d18-first-ai-numbers-brief-110-beats-bm25-mostly-on-the-hard-cases) |
| Provider chain: Groq, Gemini, GitHub Models, then Ollama only when `FIRSTMERGE_OLLAMA=1` (local runs) | Free quotas are small and change; batch jobs tolerate slower fallbacks. A provider is skipped after 2 rate-limited calls in a row, and a run stops after 2 provider failures in a row | One paid provider | [D12](../../DECISIONS.md#d12-llm-provider-chain-with-a-local-fallback) |
| Tours stored as JSON on a `data` branch | Static reads, free history and diffs, no DB hours | Neon; Vercel KV; commits to `main` | [D19](../../DECISIONS.md#d19-briefs-are-built-in-a-batch-job-and-stored-as-static-json-on-a-data-branch) |
| Rebuild when cited files change (git blob ids) or the prompt version changes | Lines move; issue edits are noisy (every comment changes `updatedAt`). A failed brief is retried once, a day later | Rebuild on issue updates | [D19](../../DECISIONS.md#d19-briefs-are-built-in-a-batch-job-and-stored-as-static-json-on-a-data-branch) |
| Keyword pages with no LLM as the fallback | Works when every provider is down; honest accuracy label | Tours on demand | [D21](../../DECISIONS.md#d21-every-issue-gets-an-understand-page-tour-first-best-match-keyword-pages-no-on-demand-tours) |
| Review explainer must not copy the reviewer's code | A suggestion block is the fix; repeating it hands over the patch | Only the generic no-code check | [D24](../../DECISIONS.md#d24-review-explainer-plain-words-in-a-batch-job-never-the-reviewers-code-phase-4c) |
| No LLM-as-judge score | No gold explanations; a judge adds cost and bias | LLM judge | [D24](../../DECISIONS.md#d24-review-explainer-plain-words-in-a-batch-job-never-the-reviewers-code-phase-4c) |

## 5. Web app

| Decision | Why | Main alternative rejected | Entry |
|---|---|---|---|
| Shiki in the browser, tokens rendered as text nodes | Highlighted HTML from data would be an XSS path | Pre-highlighted HTML from the pipeline | [D20](../../DECISIONS.md#d20-the-understand-tour-shiki-in-the-browser-as-tokens-never-html) |
| A tiny router, no library | Few screens, one path shape; costs nothing in the bundle | React Router, TanStack Router | [D20](../../DECISIONS.md#d20-the-understand-tour-shiki-in-the-browser-as-tokens-never-html) |
| Globe in plain SVG with hand-written projection | Every dot stays a focusable element; no 150 kB library | three.js on a canvas | [D32](../../DECISIONS.md#d32-pick-a-globe-in-plain-svg-and-a-paged-list-after-launch) |
| Globe shows best 60, paged list shows all | Readability at 315 repos; full ranking still available | Draw every repo | [D32](../../DECISIONS.md#d32-pick-a-globe-in-plain-svg-and-a-paged-list-after-launch) |
| View transitions after preloading chunk and data | The new page arrives drawn; prefetch never calls the API | `AnimatePresence`; router prefetch | [D33](../../DECISIONS.md#d33-motion-page-transitions-prefetch-on-intent-and-loading-that-does-not-flash) |
| Main chunk under 150 kB gzip | Fast first paint on slow phones. A written rule, checked by reading the build output; no build step enforces it | No budget | [D15](../../DECISIONS.md#d15-the-pick-screen-a-precomputed-force-layout-with-a-list-as-the-accessible-path), [D22](../../DECISIONS.md#d22-github-login-no-scope-no-stored-token-sessions-in-postgres-phase-4a) |
| Hint cookie (`fm_signed_in`) before any API call | Anonymous visitors never wake the server | Call `/api/me` on every load | [D22](../../DECISIONS.md#d22-github-login-no-scope-no-stored-token-sessions-in-postgres-phase-4a) |

## 6. Accounts, privacy and security

| Decision | Why | Main alternative rejected | Entry |
|---|---|---|---|
| GitHub OAuth with no scope; token never stored | Tracked data is public; nothing to leak | `read:user` scope; storing tokens | [D22](../../DECISIONS.md#d22-github-login-no-scope-no-stored-token-sessions-in-postgres-phase-4a) |
| Sessions in Postgres (Spring Session JDBC) | The free server sleeps; in-memory sessions would log everyone out | JWT (cannot revoke); in-memory | [D22](../../DECISIONS.md#d22-github-login-no-scope-no-stored-token-sessions-in-postgres-phase-4a) |
| Track only your own PRs, on listed repos, max 10; refresh at most every 2 minutes | Stops abuse of the shared GitHub quota and database. The cheap checks (link, listed repo, count) run before any GitHub call | Track any PR | [D23](../../DECISIONS.md#d23-build-and-merge-the-user-writes-the-fix-firstmerge-follows-the-pr-phase-4b) |
| Opt-in static profiles | Collecting public data on one page is new publishing; static so shared links load instantly | Public by default; served from the API | [D25](../../DECISIONS.md#d25-public-profile-opt-in-static-and-only-what-github-verified-phase-4d) |
| Rate limits per user, per IP and global, in memory (Bucket4j) | Sessions cannot be faked; IP headers can; one instance needs no shared store. The switch to turn them off is refused outside the `loadtest` profile | Redis-backed limits | [D27](../../DECISIONS.md#d27-rate-limits-no-cors-and-a-strict-csp-phase-5a) |
| Strict CSP with no inline script or style | The build needs none, so it is free protection | Allow `unsafe-inline` | [D27](../../DECISIONS.md#d27-rate-limits-no-cors-and-a-strict-csp-phase-5a) |
| Hard delete with cascades, all sessions removed | Deleting must be real and reach every device | Soft delete | [D28](../../DECISIONS.md#d28-privacy-page-delete-my-data-maintainer-opt-out-phase-5b) |
| Maintainer opt-out in a committed file | Public record, reviewed in a PR, one source for Java and Python | Admin page with a table | [D28](../../DECISIONS.md#d28-privacy-page-delete-my-data-maintainer-opt-out-phase-5b) |

## 7. Operations

| Decision | Why | Main alternative rejected | Entry |
|---|---|---|---|
| Request ids in JSON logs and error messages | A user's report maps to one log line | Distributed tracing (needs a collector) | [D29](../../DECISIONS.md#d29-reliability-request-ids-json-logs-a-daily-uptime-check-encrypted-backups-phase-5c) |
| Daily uptime check that opens and closes an issue | History, no mail service, logic unit-tested | External uptime service; keep-alive | [D29](../../DECISIONS.md#d29-reliability-request-ids-json-logs-a-daily-uptime-check-encrypted-backups-phase-5c) |
| Encrypted backups (AES-256, session rows left out), 14 days | Artifacts on a public repo are downloadable; retention bounds how long a deletion takes | Unencrypted; 90 days | [D29](../../DECISIONS.md#d29-reliability-request-ids-json-logs-a-daily-uptime-check-encrypted-backups-phase-5c) |
| Load test the real image under Docker's 0.1 CPU and 512 MB | Numbers must come from production's limits | Testing the live Render service | [D30](../../DECISIONS.md#d30-numbers-a-load-test-under-renders-limits-and-an-accessibility-pass-phase-5d) |
| Server refuses to start with unsafe settings | A missing secret should fail the deploy, not run against localhost | Defaults that fall back to localhost | [D31](../../DECISIONS.md#d31-deploy-the-site-built-in-actions-the-api-from-a-blueprint-settings-checked-at-start-phase-6a) |

## 8. Decisions that changed the plan

The plan in [PLAN.md](../../PLAN.md) was written before the build. These parts changed, and the reasons matter to anyone reading the plan:

| Plan said | Built instead | Why | Entry |
|---|---|---|---|
| A FastAPI AI service on Render, calls through Prahari | Python batch jobs in Actions with an in-repo LLM client | No server to keep awake; free quotas; cost does not grow with visitors | [D24](../../DECISIONS.md#d24-review-explainer-plain-words-in-a-batch-job-never-the-reviewers-code-phase-4c), [D31](../../DECISIONS.md#d31-deploy-the-site-built-in-actions-the-api-from-a-blueprint-settings-checked-at-start-phase-6a) |
| Briefs stored in Neon | JSON on the `data` branch | Static reads, history, no DB hours | [D19](../../DECISIONS.md#d19-briefs-are-built-in-a-batch-job-and-stored-as-static-json-on-a-data-branch) |
| Highlighted HTML stored with briefs | Shiki tokens in the browser | XSS risk | [D20](../../DECISIONS.md#d20-the-understand-tour-shiki-in-the-browser-as-tokens-never-html) |
| Generate on click as a fallback | Keyword pages, no AI | Zero cost, no abuse surface | [D21](../../DECISIONS.md#d21-every-issue-gets-an-understand-page-tour-first-best-match-keyword-pages-no-on-demand-tours) |
| Vercel git integration with a deploy hook | Vercel CLI in Actions | User data must not enter git history | [D31](../../DECISIONS.md#d31-deploy-the-site-built-in-actions-the-api-from-a-blueprint-settings-checked-at-start-phase-6a) |
| A d3-force constellation map | An SVG globe and a paged list | Unreadable at 315 repos | [D32](../../DECISIONS.md#d32-pick-a-globe-in-plain-svg-and-a-paged-list-after-launch) |
| Embeddings and tree-sitter for retrieval | BM25 plus outlines | Beat the baseline without them; kept the pipeline small | [D17](../../DECISIONS.md#d17-brief-pipeline-v1-one-validated-llm-call-over-bm25-candidates) |

## 9. Known trade-offs we accept

- **Freshness for cost:** data is usually up to about 5 hours old, and older when a scheduled run starts late.
- **Latency for signed-in users:** the first action after a sleep waits one to two minutes.
- **Keyword pages are wrong about 4 times in 10.** They are labelled and replaced by tours.
- **Rate limits cannot protect a 0.1 CPU core** from a flood; anonymous traffic avoids the API for this reason.
- **Profile changes and deletions reach public pages at the deploy after the next sync,** usually within 5 hours.
- **Daily uptime checks** find an outage within 24 hours, not minutes.
- **The LLM budget is per run in Actions, not per day.** The daily budget file lives in the runner's temp folder, which starts empty each run. `--max-new` (15 briefs, 20 reviews), the time limit and the providers' own quotas are the real caps.
- **One catalogue file** grows with the number of issues; a split is planned.
