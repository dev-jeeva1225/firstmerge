# FirstMerge

**From "I want to contribute" to your first merged pull request.**

Beginner issues exist, but most newcomers never get a PR merged. They pick repos where nobody replies, issues someone already claimed, or code they cannot find their way into. FirstMerge fixes those three failure points:

1. **Pick:** beginner issues ranked by how fast maintainers actually reply and how often they merge outside contributors' PRs. Claimed issues and repos closed to outsiders are hidden.
2. **Understand:** a guided tour of the exact files and lines to change, the request flow, and the existing test to copy. Every pointer is a real, checked line citation.
3. **Build and merge:** claim first, then write the fix yourself. FirstMerge tracks the PR and explains review comments in plain words.

FirstMerge **explains; it never writes your patch.** Maintainers reject AI-written drive-by PRs, and the learning should be yours.

> Status: Phases 0–4 done. Phase 4 (Build and Merge): GitHub sign-in, a Build step (claim, checklist), PR tracking from opened to merged, review comments explained in plain words, and an opt-in public profile with a "first merged PR" card to share, then a UI review at desktop and phone widths. Next: Phase 5 (hardening). On top of Phase 3 (Understand): a guided tour of the exact code each beginner issue touches, written by an AI pipeline that is checked against the repo and never writes the fix. On top of Phase 2 (Pick screen: repos ranked by how they treat newcomers) and Phase 1 (GitHub sync, repo health, claim detection). See [PLAN.md](PLAN.md) for scope and phases, and [DECISIONS.md](DECISIONS.md) for the reasoning behind each choice.

## How it works

```
GitHub Actions (every 4 h): sync repos, issues, PR history → score health → build briefs → export JSON
                             refresh tracked PRs → explain new review comments
Vercel: React app + static JSON  ← anonymous visitors (no login, no cold start)
Render: Spring Boot API (GitHub login, PR tracking)
Neon: Postgres
```

Everything runs on free plans with no card and no subscription.

## Repo health, measured

A repo is listed only if, over the last 120 days:
- it had pushes in the last 45 days,
- at least 4 different outside contributors opened PRs, and at least one was merged,
- the median first reply from a maintainer was under 7 days (bot comments do not count),
- it has at least 2 unassigned beginner issues, 500+ stars, and is over a year old.

Curation code: [`ai/src/firstmerge_ai/curation.py`](ai/src/firstmerge_ai/curation.py). Latest results: [`data/curation-report.md`](data/curation-report.md).

## Run locally

```bash
cd api && ./mvnw -B verify                 # Java 21 + Docker
cd ai && uv sync && uv run pytest -q       # Python 3.12 + uv
cd web && npm ci && npm run dev            # Node 22
```

GitHub sign-in (optional, for PR tracking): create a GitHub OAuth App (Settings → Developer settings → OAuth Apps) with homepage `http://localhost:5173` and callback `http://localhost:5173/login/oauth2/code/github`. Export `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` in your shell, start Postgres and run `cd api && ./mvnw spring-boot:run`. The Vite dev server forwards `/api`, `/oauth2` and `/login/oauth2` to the API, so the session cookie stays on one origin. The cookies are always `Secure`; Chrome and Firefox accept that on `http://localhost`, Safari may not, so test sign-in in Chrome or Firefox.

## License

MIT
