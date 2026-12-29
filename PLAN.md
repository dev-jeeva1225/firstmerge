# FirstMerge: build plan

> From "I want to contribute" to your first merged PR.
> FirstMerge finds beginner issues in repos whose maintainers actually reply, gives a guided tour of the exact code to change, and follows the PR until it is merged. It explains; the contributor writes the code.

Status (2026-12-26): Phases 0–5 done (data platform, Pick screen, briefs and the Understand tour, Build and Merge, then hardening: rate limits and CSP, privacy and deletion, logs, uptime and backups, a load test and an accessibility pass, D27–D30). brief-1.1.0 beats BM25 on holdout (D18). Next: Phase 6 (launch), planned below in "Launch plan". UI direction comes from `prototype/index.html` (v2).

> Update (2026-12-29): FirstMerge is live (Phase 6a, D31), with the globe, motion and no-tour changes since (D32–D34). Parts of this plan changed during the build: sections 3, 8 and 9 still describe the first design (a FastAPI service on Render, calls through Prahari, a Vercel deploy hook, Sentry, 90-day backups). What was built, and why each part changed, is in [docs/architecture/DESIGN-DECISIONS.md](docs/architecture/DESIGN-DECISIONS.md#8-decisions-that-changed-the-plan) and [docs/architecture/HLD.md](docs/architecture/HLD.md).

---

## 1. Problem (research-backed)

Beginner issues exist, but most newcomers never get a PR merged. They fail at three points:

1. **Picking:** they choose dead repos, issues already claimed, or issues that are too big.
2. **Understanding:** they cannot find where to start in an unfamiliar codebase.
3. **Review:** terse review comments make them give up halfway.

Evidence:
- Steinmacher et al. list finding a task, understanding the code and getting a community response as the top newcomer barriers.
- Tan et al. (FSE 2020) found that many good first issues are not resolved by newcomers, and that the labelled issues are often not beginner-friendly. (Add exact figures and links in Phase 0.)
- A 2026 study found 37% fewer new good-first-issue labels per repo since generative AI, while newcomer participation went up.
- In 2026 maintainers push back on AI-written "slop" PRs: tldraw auto-closes outside PRs, Ghostty restricts them, and GitHub added PR restrictions.

FirstMerge is the **anti-slop on-ramp**. It sends people only to welcoming repos and unclaimed issues, asks them to claim before coding, and never writes their patch.

## 2. v1 scope

| In v1 | Later |
|---|---|
| ~150 curated repos (Java/Spring, Python/FastAPI, React/TS), refreshed every 3–6 h | Any repo on request |
| Repo health: median first reply, newcomer merge rate, last activity, closed-to-outsiders detection | Maintainer-side dashboard |
| Claim detection (assignee + "can I take this" comments) | Claim reservations |
| Issue brief + guided code tour (files, lines, flow, tests, steps) | Multi-language tours beyond Java/Python/TS |
| GitHub login, PR tracking, review comments in plain words | Notifications by email/Telegram |
| Public profile + "first merged PR" share card | Leaderboards |

**No login to browse or read briefs.** GitHub login only for PR tracking and the profile.

## 3. Architecture

```
React app (Vercel)
   │  /api/*
   ▼
Spring Boot API (Render)  ── GitHub GraphQL/REST (PR tracking, OAuth)
   │        │
   │        └── Postgres + pgvector (Neon)
   ▼
FastAPI AI service (Render)  ── review explainer
   └── LLM calls through Prahari (PII masking, cache, budgets, failover) → Gemini / Groq

GitHub Actions cron (every 3–6 h)
   ├── trigger Spring Boot sync endpoint (repos, issues, PR history, health)
   └── run Python brief pipeline for new unclaimed issues → writes briefs to Neon
```

- **Spring Boot (Java 21)** owns the product: the curated repo list, sync jobs, health scoring, claim detection, issues API, GitHub OAuth, PR tracking, rate limits (Bucket4j), and Flyway migrations.
- **FastAPI (Python)** owns the AI work:
  - brief generation: shallow clone at a pinned commit → file and symbol index (tree-sitter) → candidate files by BM25 + embeddings on the issue text → LLM → validated JSON with line citations
  - review-comment explainer (on demand)
  - the eval harness
- **Briefs are precomputed, not generated on click.** A GitHub Actions cron job (free on public repos) runs the Python pipeline after each sync, for new unclaimed issues only. Reasons: cloning a repo takes too long for a click, Render free has 512 MB RAM and an ephemeral disk, and batch runs keep LLM usage inside free quotas. There is no on-demand generation: until a full tour exists, an issue gets a keyword page built without an LLM (D21).
- **Brief freshness:** each brief stores the commit SHA it was built from. A brief is rebuilt when the cited files change on the default branch.
- **Why two services:** each language is used where its ecosystem is strongest. Java handles a long-running, scheduled, stateful platform; Python handles parsing, embeddings and LLM tooling. They talk over plain HTTP + JSON.

## 4. UI stack (open source, proven)

| Need | Library | Why |
|---|---|---|
| App shell | React 19 + Vite + TypeScript + Tailwind v4 | Fast and familiar (Prahari uses it) |
| Base components | **shadcn/ui** (Radix) | Accessible; we own the code, so it can be restyled freely |
| Motion | **Motion** (formerly Framer Motion) | Page transitions, stepper, layout animations |
| Signature effects | **Magic UI**: Animated Beam (request flow), Border Beam (best-match card), Number Ticker (stats), Terminal (test output), Confetti | Ready-made polish, MIT |
| Repo map | A globe drawn as React SVG from plain vector math (D32; d3-force until launch) | Full control; at most 60 dots, so SVG is fine; a paged list view on mobile and for screen readers |
| Code tour | **Shiki**, run in the pipeline: tokens are stored with the brief, so the browser gets ready HTML | Accurate VS Code highlighting with no highlighter in the client bundle (Monaco is ~2 MB) |
| Command palette | **cmdk** (shadcn Command) | ⌘K to jump to a repo or issue |
| Toasts | **Sonner** | |
| Small charts | shadcn charts (Recharts) | Repo-health sparklines |
| Data fetching | TanStack Query | Caching and retries |
| Icons, fonts | lucide-react; Geist + Geist Mono | |
| Share image | **Satori / @vercel/og** on Vercel | LinkedIn preview image of the "first merged PR" card, free |

Rules: respect `prefers-reduced-motion`, full keyboard navigation, WCAG AA contrast, one primary action per screen, and the 4-step journey always visible.

## 5. Data model (first cut)

- `repo`: id, full_name, stack[], stars, has_contributing, closed_to_outsiders, last_activity_at
- `repo_health`: repo_id, median_first_reply_h, newcomer_merge_rate, sample_size, computed_at
- `pr_history`: repo_id, number, author, created_at, merged_at, first_maintainer_reply_at (raw data behind repo_health)
- `issue`: id, repo_id, number, title, labels[], state, assignee, claimed (bool + by + evidence), difficulty_est, updated_at
- `brief`: issue_id, commit_sha, json (files, flow, stops, steps, highlighted snippets), model, prompt_version, created_at
- `app_user`: github_id, login, skills[]
- `tracked_pr`: user_id, repo, number, issue_id, state, events jsonb, last_synced_at

## 6. Quality: evals with honest numbers

1. **Brief file recall@3:** on 100 historical closed good-first issues, did the brief's top 3 files include a file the merged fix actually changed?
   - Ground truth: the PR linked as closing the issue (GraphQL `closedByPullRequestsReferences`), using only its non-test source files.
   - **No leakage:** build each brief from the parent commit of the fix, so the answer is not in the code. Prefer issues created after the model's training cutoff.
   - Baseline to beat: plain BM25 on file paths and contents.
2. **Citation validity:** every cited file and line range must exist at that commit. A validator enforces this before saving, with a target of 100%.
3. **Claim detection:** precision and recall on 100 hand-labelled issue comments.
4. **Health score usefulness:** do high-score repos actually merge newcomer PRs more often? Checked on held-out data.

Results go in `evals/results/` and the README, the same habit as Prahari.

## 7. Phases (about 3.5 weeks, hard stop at day 24)

If time runs short, cut in this order: ⌘K palette, share image, review explainer. Never cut evals or the citation validator.

Each phase ends with a short what / why / alternatives / interview-answer note in `DECISIONS.md`.

| Phase | Days | Deliverable |
|---|---|---|
| **0. Foundations** | 0–1 | PLAN, DECISIONS, monorepo skeleton (`api/`, `ai/`, `web/`), CI, curated-repo criteria and first seed list |
| **1. Data platform** | 1–5 | Day-1 spike: confirm whether `authorAssociation` on old PRs is a snapshot or current. Then Spring Boot sync over GitHub GraphQL, schema + Flyway, health scoring, claim detection v0, `/issues` + `/repos` APIs, tests with Testcontainers + WireMock |
| **2. Pick screen** | 5–8 | shadcn shell, journey stepper, constellation on real data, best-match card, list fallback |
| **3. Brief + tour** | 8–13 | Python brief pipeline + GitHub Actions batch job, citation validator, Shiki code tour, Animated Beam flow. Start with the eval set so quality is measured from day one. |
| **4. Build + merge** | 13–16 | GitHub OAuth, PR tracking sync, review explainer, Terminal, profile, share card. **Final UI review with you here.** |
| **5. Evals + hardening** | 16–19 | Final eval numbers, rate limits, quotas, error states, a11y pass, load test |
| **6. Launch** | 19–24 | Deploy (Vercel + Render + HF Spaces + Neon), README with diagrams, demo video, **your own 2–3 merged PRs via FirstMerge**, LinkedIn post |

## 8. Production at ₹0 (no card, no subscription)

Principle: **the anonymous path never touches a sleeping server.** A visitor who picks skills and reads a brief is served static JSON from Vercel's CDN. Spring Boot is woken only by logged-in actions.

```
GitHub Actions (cron, every 4 h)            Vercel Hobby (CDN)
  1. sync  ──► Neon Postgres                  web app + /data/*.json (repos, issues, briefs)
  2. score + claims                              ▲ anonymous visitors read only this
  3. briefs (Python, local embeddings,           │
     LLM via provider chain)                     │
  4. export JSON ──► commit to `data` branch ──► Vercel deploy hook
Render free: Spring Boot API (login, PR tracking, profile)  · FastAPI (review explainer)
```

| Layer | Service (free plan) | Limits that matter | How we stay inside |
|---|---|---|---|
| Web + static data | Vercel Hobby | Personal, non-commercial use only; 100 GB transfer/month | Portfolio, no ads; JSON gzip, a few MB |
| OG share images | `@vercel/og` on Vercel | Function invocations count | Cache images by URL |
| API | Render free web service | 512 MB RAM, sleeps after 15 min, 750 h/month shared with Prahari | No keep-alive; JVM flags from Prahari's Dockerfile; "waking up" UI |
| AI service | Render free web service | Same pool | Sleeps; only the review explainer |
| Database | Neon free (separate project from Prahari) | 1 GB storage, 100 CU-hours/month, scales to zero after 5 min | Only Actions jobs and logged-in users wake it; no code embeddings stored |
| Jobs | GitHub Actions | Free on **public** repos; 6 h per job | Repo stays public; sync + briefs ≈ 10–20 min per run |
| GitHub data | GitHub App installation token | 5,000 REST req/h; GraphQL 5,000 points/h | GraphQL batching, ETags, incremental sync (`updatedAt`) |
| Login | GitHub OAuth App | Free | Scope `read:user` only |
| Embeddings | `all-MiniLM-L6-v2` run inside Actions | CPU only | No embedding API needed |
| LLM | Provider chain through Prahari's routing: Groq → Gemini → GitHub Models → **local Ollama in Actions** | Free daily quotas are small and change without notice (Gemini Flash reports range 20–1,500/day) | Precompute; daily brief budget; local small model as the last fallback so a quota cut never stops the pipeline |
| Errors | Sentry Developer (free) | 5k errors/month | Sample, scrub PII |
| Backups | Nightly `pg_dump` as an Actions artifact | 90-day retention | Small DB |
| Domain | `firstmerge-one.vercel.app` | — | No paid domain |

Production checklist (Phase 5), reviewed on 2026-12-26 against the code. Four PRs:

- **5a. Hardening.**
  - Rate limits with Bucket4j, kept in memory (one instance, nothing to share).
    - Signed-in writes are limited per GitHub user, because an IP is spoofable when Render is called directly: adding a PR, refreshing one, and switching the profile.
    - Anonymous endpoints (`/api/v1/**`, the login start) are limited per client IP, with a global ceiling per group as the backstop when the IP is spoofed.
    - A refusal is a 429 ProblemDetail with `Retry-After`.
  - CORS stays off: the browser reaches the API on the same origin through the Vercel rewrite, so no cross-origin access is granted. A test keeps it that way.
  - Security headers on Vercel (CSP, frame-ancestors, nosniff, Referrer-Policy, Permissions-Policy). `vite preview` serves the same headers from `vercel.json`, so the CSP is tested in a real browser before deploy. The API keeps Spring Security's defaults, also checked by a test.
- **5b. Privacy.** A `/privacy` page: what is stored (GitHub id, login, name, avatar, tracked PRs, the profile switch) and how to delete it. `DELETE /api/me` removes the account and everything under it and signs the user out. Maintainers can opt a repo out through `data/opt-out.txt`, which curation and sync honour.
- **5c. Reliability.** Structured JSON logs (Spring Boot's built-in ECS format, no dependency). A daily Actions job checks the live URLs and opens an issue on failure (gated until Phase 6 deploys). A nightly `pg_dump` artifact. A check that a failed job keeps the last good data live. **Sentry is dropped:** one more account and secret, and logs plus the daily check cover this traffic.
- **5d. Numbers.** k6 against the API in Docker, capped at 512 MB like Render free, with results in `loadtest/results/`. Not against Vercel's CDN (their fair-use rules) and not against Render (its hours are shared with Prahari). A keyboard and screen-reader walkthrough of the whole journey. Final numbers in the README from result files.
- **Moved to Phase 6:** the cold-start measurement, which needs the real deployment. In the same deploy that publishes the privacy page: turn on `BACKUP_ENABLED` (with a random `BACKUP_PASSPHRASE`) and `UPTIME_ENABLED` (with `SITE_URL`, `API_URL`), and set `SPRING_PROFILES_ACTIVE=prod` on Render (D29).
- **Already done:** OAuth tokens are never stored (D22); there is no GitHub App key. Dependabot is on.

Launch plan (Phase 6), reviewed on 2026-12-27 against the code. Three steps:

- **6a. Deploy code (no accounts needed, one PR).**
  - **One Deploy workflow builds and publishes the site with the Vercel CLI** (`vercel build` then `vercel deploy --prebuilt --prod`). It does not use Vercel's git integration with a deploy hook. It runs after each Briefs run, on a push to `main`, and by hand. It assembles:
    - the code from `main`;
    - the catalogue and public profiles from the newest sync artifact;
    - the briefs from the `data` branch.

    Why not the deploy hook: profiles are user data. On a public `data` branch they would stay in git history after a user deletes them. An artifact expires; a commit does not.
  - Each deploy removes older production deployments, so a deleted profile is not left at an old deployment URL. The first deploy also checks that an old URL is not public (Vercel's docs disagree on this).
  - `vercel.json` sends `/api`, `/oauth2`, `/login/oauth2` and `/logout` to Render. The Render origin comes from a repository variable at deploy time. Vercel's proxy waits up to 120 s for the first byte, which covers a cold start; the web app already shows "waking up".
  - `render.yaml`: a Blueprint for the API only (Docker, free plan, health check `/livez`, secrets entered in the dashboard). **The FastAPI service is dropped:** it is an empty stub, and the review explainer runs in Actions (D24). That saves Render hours shared with Prahari.
  - The `prod` profile refuses to start on a localhost database or public URL. The review in D30 found that a missing setting fell back to localhost.
  - A static share image and Open Graph tags for link previews. **`@vercel/og` is dropped:** a function per preview is one more moving part, and a fixed image covers a portfolio link.
  - A cold-start measurement: a manual workflow and `ops/coldstart.py` that time `/livez` and readiness after the service has slept. Results go in `loadtest/results/`. It is run by hand a few times, never on a schedule.
  - The privacy page is corrected: a deleted public profile leaves the site at the next deploy (within about 4 hours), not "at once".
  - `docs/DEPLOY.md` (the setup steps below), an architecture diagram in the README, and D31.
- **6b. Accounts and first deploy (the owner's steps, then checks together).**
  - Neon project, Render service from the Blueprint, Vercel project and token, and a production GitHub OAuth App.
  - Secrets and variables, then turn on in this order: sync, briefs, deploy, reviews, backup, uptime.
  - Check live:
    - the CSP and headers;
    - sign-in through the rewrite;
    - delete-my-data;
    - an old deployment URL is not public;
    - the cold start, measured and committed.
- **6c. Launch.** The owner's own 2–3 merged PRs through FirstMerge, a short demo video, and a LinkedIn post (draft provided). The README numbers stay tied to result files.

Known trade-off: Render free docs say "not for production". We accept it because only logged-in actions hit Render, and the cold start is shown honestly in the UI.

## 9. Zero-cost budget (old notes)

- **GitHub API:** 5,000 REST requests/hour, plus 30 search requests/minute with a token. Sync of about 150 repos every 3–6 h uses a small fraction of that.
- **LLM:** briefs are generated once per issue and cached for everyone. Each brief takes about 2 LLM calls. A daily cap per IP applies to anonymous users.
- **Render free:** 750 instance hours per workspace per month, **shared by all free services** (Prahari included). Services sleep after 15 minutes idle and wake in about a minute. So: no keep-alive pings for FirstMerge, sync and brief jobs run in GitHub Actions, and the UI shows a friendly "waking up" state on cold starts.
- **Hugging Face Spaces:** 2026 forum reports say free CPU Spaces may now be limited or need PRO. Do not depend on it. FastAPI also deploys on Render (it sleeps when idle, so it uses few hours).
- **GitHub Actions:** free for public repos; runs sync and brief batches.
- **Neon free storage:** about 150 repos and a few thousand issues and briefs is far below the limit.

## 10. Risks and answers

| Risk | Answer |
|---|---|
| Fewer good first issues (−37%) | Also include `help wanted` + small-diff heuristics; curate repos that keep labelling |
| Repos closing to outsiders | Detect from PR history and CONTRIBUTING; hide them; re-check weekly |
| Many users pile onto one issue | Hide claimed issues; show "N people viewing"; claim-first flow |
| Wrong briefs | Citation validator; recall@3 measured and shown; "report a wrong pointer" button |
| Large repos are too complex | v1 limited to small and medium repos (file count cap) |
| Free-tier limits | Precomputed briefs, quotas, provider failover through Prahari, no keep-alive pings |
| `authorAssociation` reflects today, not PR time | Compute "newcomer" ourselves from `pr_history`: an author's first merged PR in that repo |
| Maintainers object to being listed | Public opt-out: a maintainer can remove a repo with one issue or form; we never post on GitHub for users |

## 11. Definition of done

- A stranger opens the link, picks skills, reads a brief and tour **without logging in**, in under 60 seconds.
- A logged-in user's real PR is tracked through to merge.
- Eval numbers are published in the README.
- 2–3 real merged PRs by Jeevan, made through FirstMerge.
- Demo video recorded and LinkedIn post published.
