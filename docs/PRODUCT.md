# FirstMerge: product guide

This guide explains what FirstMerge does, for whom, and how each part behaves from the user's side. It does not assume any knowledge of the code. The technical design starts in [architecture/HLD.md](architecture/HLD.md).

Live site: https://firstmerge-one.vercel.app

## Contents

1. [The problem](#1-the-problem)
2. [Who it is for](#2-who-it-is-for)
3. [Product principles](#3-product-principles)
4. [The journey](#4-the-journey)
5. [Screens in detail](#5-screens-in-detail)
6. [Signed out vs signed in](#6-signed-out-vs-signed-in)
7. [What the AI does and does not do](#7-what-the-ai-does-and-does-not-do)
8. [Data, privacy and deletion](#8-data-privacy-and-deletion)
9. [How fresh the data is](#9-how-fresh-the-data-is)
10. [Honest states and edge cases](#10-honest-states-and-edge-cases)
11. [What FirstMerge does not do](#11-what-firstmerge-does-not-do)
12. [Glossary](#12-glossary)

## 1. The problem

Beginner issues exist on GitHub, but most newcomers never get a pull request merged. They fail at three points:

| Failure point | What goes wrong | FirstMerge's answer |
|---|---|---|
| Picking | They choose repos where nobody replies, issues someone already claimed, or repos that only accept PRs from their own team. | Repos are ranked by how maintainers really treat newcomers, measured from each repo's recent PR history. Claimed issues are flagged, and repos closed to outsiders are shown dimmed with no issues. |
| Understanding | They cannot find where to start in an unfamiliar codebase. | A guided tour of the exact files and lines to look at, checked against the real code. |
| Review | Short, technical review comments make them give up halfway. | FirstMerge follows the PR and explains each review in plain words. |

The research behind this list is in [PLAN.md](../PLAN.md) section 1.

## 2. Who it is for

- **Primary user:** a developer who wants a first (or early) merged open-source PR and knows one of the supported ecosystems: Java and Spring, Python and FastAPI, or React and TypeScript.
- **Secondary user:** a recruiter or reviewer who opens the site from a portfolio or a shared profile link. They must see value in seconds, without signing in.
- **Maintainers** are affected but are not users. FirstMerge must reduce their load, never add to it. They can remove their repo (see [section 8](#8-data-privacy-and-deletion)).

## 3. Product principles

These rules shape every feature. Each links to the decision that set it.

1. **Explain, never write the patch.** Tours and review explanations point to files, lines and steps. They never contain the fix. Maintainers reject AI-written drive-by PRs, and the learning should belong to the contributor ([D3](../DECISIONS.md#d3-explain-never-write-the-patch)).
2. **Use existing issues only.** FirstMerge never creates issues ([D1](../DECISIONS.md#d1-use-existing-issues-never-generate-issues)).
3. **Open first, sign in only to track.** Browsing, tours and profiles need no account ([D5](../DECISIONS.md#d5-open-first-login-only-to-track)).
4. **Honest numbers and honest states.** Every metric comes from real data. AI text is labelled as AI. Missing data says "unknown", never a guess.
5. **Zero cost.** Everything runs on free plans with no card. The cost grows with the number of issues and tracked PRs, never with the number of visitors ([D21](../DECISIONS.md#d21-every-issue-gets-an-understand-page-tour-first-best-match-keyword-pages-no-on-demand-tours)).
6. **A visitor never waits for a sleeping server.** Anything a signed-out visitor reads is a static file on a CDN ([D11](../DECISIONS.md#d11-static-read-path-for-anonymous-users)).

## 4. The journey

The header always shows the four steps: Pick, Understand, Build, Merge.

```mermaid
flowchart LR
  P["1 Pick<br/>choose a repo and an issue"] --> U["2 Understand<br/>read the code tour"]
  U --> B["3 Build<br/>claim, write the fix, open a PR"]
  B --> M["4 Merge<br/>follow reviews until merge"]
  M --> S["Share<br/>public profile and card"]
  P -. "no tour yet" .-> B
```

A typical first visit:

1. The visitor picks one or more stacks (for example Python). The globe and list show matching repos, best first, and a "best match" card suggests one issue.
2. They open the tour for that issue. It shows the files to look at, the cited lines with syntax colours, how the code flows, and a plan in plain steps.
3. On Build, they copy a claim comment, post it on GitHub, and wait for a maintainer to agree. They write the fix themselves and open the PR.
4. They sign in with GitHub and paste the PR link. The Merge screen then shows the PR's timeline: checks, each review with a plain-words explanation, and the merge.
5. After the merge, they can make their profile public and share a "first merged PR" card on LinkedIn.

If an issue has no tour yet, "Start on this issue" leads straight to Build. The tour is an extra, not a gate ([D34](../DECISIONS.md#d34-no-tour-yet-still-means-the-next-step-not-github)).

## 5. Screens in detail

### Pick (`/`)

The home page. Its job is one decision: which issue to open first.

- **Stack chips:** Java, Spring Boot, Python, FastAPI, TypeScript and React. Choosing none shows every repo. The choice is kept in the URL (so a link reproduces it) and in the browser.
- **Globe view:** a spinning globe of the best 60 matching repos, taken from each ecosystem in turn, so no region is empty. Each dot's colour is the repo's tier and its size is the number of free beginner issues. Drag to spin, click or use the arrow keys to select. Selecting a repo turns it to the front and draws flight paths to its nearest neighbours.
- **List view:** every matching repo as a table, 20 per page. It is the default on phones and the accessible path for screen readers.
- **Side panel:** the selected repo's numbers (newcomer merge rate, median first reply, sample size) and its open beginner issues.
- **Best match card:** one suggested issue. Within a repo, an issue with a full tour comes first, then the issue with the fewest comments, then the most recently updated. Few comments usually means nobody is halfway through it.

**Tiers.** Each repo gets one of five tiers from its health score (0 to 100):

| Tier | Rule | Meaning |
|---|---|---|
| Welcoming | score 60 or more | Strong record with newcomer PRs |
| Mixed record | score 35 to 59 | Merges some newcomer PRs, or replies slowly |
| Weak record | score under 35 | Newcomer PRs mostly wait or get closed |
| Not enough data | fewer than 3 decided newcomer PRs | Too few PRs to judge |
| Closed to outsiders | 5 or more outside PRs decided and none merged | Only accepts PRs from its own team |

The score is 60 × newcomer merge rate + 40 × reply speed. A "newcomer" is an author with no earlier merged PR in that repo, computed by FirstMerge from PR history, because GitHub's own label shows today's status, not the status when the PR was opened ([D6](../DECISIONS.md#d6-health-score-from-real-pr-history-not-stars)). The full formula is in [architecture/LLD-api.md](architecture/LLD-api.md).

**Which repos are listed.** A repo is in the catalogue only if, over the last 120 days, it had pushes in the last 45 days, at least 4 different outside contributors with at least one merge, a median first maintainer reply under 7 days (bots do not count), at least 2 unassigned beginner issues, 500+ stars, and an age of more than one year. The current list and the reasons for each repo are in [data/curation-report.md](../data/curation-report.md).

### Understand (`/understand/<owner>/<repo>/<n>`)

A guided tour of one issue. There are three possible states:

| State | What the visitor sees |
|---|---|
| Full tour | Written by AI, then checked. A list of stops (one per cited file, "change" files tagged), the cited lines with real line numbers and colours, a reason per stop, a permalink to the lines on GitHub at the exact commit, "How the code flows" as a timeline, and "Your plan" as numbered steps. |
| Keyword page | No AI used. The top 3 files found by keyword search, a 24-line window in each, and the words that matched. It says plainly that one of the top three files was right about 6 times in 10 on past fixes, and to confirm before planning. |
| No tour yet | The issue is new or its tour failed the checks. The primary action leads to Build, with a side link to read the issue on GitHub. |

Every full tour says that an AI wrote it, when, that every pointer was checked against the code, and that it never writes the fix. A "Report a wrong pointer" link opens a prefilled GitHub issue.

### Build (`/build/<owner>/<repo>/<n>`)

The step where the user does the work.

- **Claim comment:** a template to copy and post on the issue. Its plan line is left as "[one sentence in your own words]", on purpose: the approach must be the user's ([D23](../DECISIONS.md#d23-build-and-merge-the-user-writes-the-fix-firstmerge-follows-the-pr-phase-4b)).
- **Checklist:** six steps from claiming to opening the PR. Ticks are kept in the browser only. Without a tour, the checklist explains how to find the code instead.
- **Track your PR:** paste the PR link. Signed out, the one primary action is signing in, and GitHub returns the user to the same page.

### Merge (`/merge`, signed in)

One timeline per tracked PR: opened, checks, each review with the maintainer's words, then merged or closed.

- **In plain words:** above each review, a short AI explanation (1 to 3 sentences and up to 5 actions, each tied to the comment it comes from). It is labelled "Written by AI from the review. If they differ, the review wins."
- **Refresh:** fetches the PR again, at most once every 2 minutes per PR. The scheduled job also refreshes open PRs every few hours.
- **Stop tracking:** removes the PR from FirstMerge.
- **First merge:** confetti plays once per PR per browser, and "Share your merge" opens the share card.

**Rules for tracking a PR:** it must be a `github.com/<owner>/<repo>/pull/<n>` link, the repo must be one FirstMerge lists, the signed-in user must be the PR's author, and a user can track at most 10 PRs.

### Profile (`/u/<login>`)

A contributor's public page: merged PRs among the ones they tracked, three numbers (merged PRs, projects, lines changed), the date of the first merge, and a link to each PR.

- **Opt-in.** Profiles are private by default. The owner switches it on from the share dialog or the profile page.
- **Verified by construction.** A PR can only be tracked by its author, on a listed repo, and the merge state comes from GitHub. So a profile cannot claim a merge that did not happen.
- **Share card:** "{name} got their first PR merged into {repo}", with days from open to merge, files and lines, and reviews before merge. Buttons: Share on LinkedIn, Copy link, Make private.

### Privacy (`/privacy`)

The contract with users. It lists exactly what is stored, where, for how long, which AI providers see what, how to delete everything, and how a maintainer removes their repo. Any change that stores or sends new user data must update this page in the same PR.

## 6. Signed out vs signed in

| Capability | Signed out | Signed in |
|---|---|---|
| Browse repos and issues | Yes | Yes |
| Read tours and keyword pages | Yes | Yes |
| Build checklist and claim template | Yes | Yes |
| Track PRs, see review explanations | No | Yes |
| Public profile and share card | View others' | Own, opt-in |
| Delete my data | Nothing to delete | One button |

Sign-in uses GitHub and asks for **no permissions** (no scope). GitHub then shares only the public profile. FirstMerge never stores the user's GitHub token ([D22](../DECISIONS.md#d22-github-login-no-scope-no-stored-token-sessions-in-postgres-phase-4a)).

The API runs on a free server that sleeps after 15 minutes. The first signed-in request after a sleep can take about a minute, and the site shows "waking up the server" meanwhile. Signed-out visitors never trigger this.

## 7. What the AI does and does not do

| AI feature | Input | Output | Checks before anyone sees it |
|---|---|---|---|
| Code tour | Public issue text and outlines of 20 candidate files at a fixed commit | Up to 4 files with line ranges and reasons, a flow, a plan | Valid schema; every cited file and line exists and was shown to the model; no code to paste |
| Review explanation | A maintainer's review text and inline comments on a tracked PR | 1–3 sentence summary, up to 5 actions | Valid schema; comment numbers exist; no code to paste; no copy of the reviewer's own code |
| Keyword page | Issue text and the repo's files | Top 3 files and line windows | No AI is used |

What the AI never does:

- It never writes the fix, as a diff or as code to paste.
- It never runs on a click. All AI work runs in scheduled batch jobs, so an AI outage never breaks a page.
- It never sees user data. Prompts contain only public issue text, public code and public review text.

Quality is measured, not judged by eye. On 54 held-out real issues, the tour's first file is right 63% of the time, against 32% for keyword search. The numbers and method are in [architecture/LLD-ai.md](architecture/LLD-ai.md) and the [README](../README.md#measured).

## 8. Data, privacy and deletion

| Who | What FirstMerge keeps |
|---|---|
| Visitor | Nothing on the server. Chosen stacks and checklist ticks stay in the browser. |
| Signed-in user | GitHub id, login, name, avatar link, sign-in times, and a session in the database (30 days). |
| Tracked PRs | Public GitHub data about the PR, including review text. |
| Public profile | Only what the page shows. Never the GitHub id or open PRs. |

- **Delete my data:** one button on the privacy page (linked from the footer and the account menu). It removes the account, its tracked PRs and review explanations, and signs out every device at once. A public profile page disappears with the next site update, usually within 5 hours. Encrypted backups keep a deleted account for at most 14 days.
- **Maintainer opt-out:** a maintainer opens a "Remove my repo" issue, and the repo is added to `data/opt-out.txt`. FirstMerge then never fetches that repo again ([D28](../DECISIONS.md#d28-privacy-page-delete-my-data-maintainer-opt-out-phase-5b)).

## 9. How fresh the data is

| Data | Refreshed | By |
|---|---|---|
| Repos, issues, claims, health scores | Every 4 hours | Sync job |
| Code tours and keyword pages | After each sync, about 15 new tours and keyword pages for 20 repos per run | Briefs job |
| Tracked PRs | Every 4 hours, or on Refresh | Track step of the sync, or the user |
| Review explanations | After each sync | Reviews job |
| The live site | After each briefs run | Deploy job |

A new review can take up to about 4 hours to get an explanation. Profile visibility changes take effect at the next site update.

## 10. Honest states and edge cases

- **Claimed issue:** shown as "claimed", never suggested as the best match. Claims are an assignee, or a comment like "can I work on this" from a non-maintainer in the last 21 days. Old claims expire.
- **Repo closed to outsiders:** shown dimmed, with no issues and the reason.
- **No tour:** the journey continues to Build (see above).
- **Tour fails the checks:** it is dropped, never shown. A good older tour stays until a new one replaces it.
- **Cold server:** "waking up the server" for signed-in actions.
- **Unknown numbers:** shown as "unknown", not 0.
- **Reduced motion:** every animation stops. The globe does not spin and selections turn at once.

## 11. What FirstMerge does not do

- It does not write code, create issues, or post on GitHub for the user.
- It does not cover every repo on GitHub, only the curated list (about 315 repos).
- It does not read private repos or ask for any GitHub permission.
- It does not send notifications by email or chat.
- It does not generate tours on demand.

## 12. Glossary

| Term | Meaning |
|---|---|
| Beginner issue | An open issue labelled `good first issue`, `help wanted` or similar. |
| Newcomer PR | A PR whose author had no earlier merged PR in that repo. |
| First reply | The first comment or review on a PR by a maintainer, not a bot. |
| Health score | 0–100, from newcomer merge rate and reply speed over recent PR history. |
| Claim | Evidence that someone is already working on an issue. |
| Brief | The stored JSON behind a full tour. "Brief" and "tour" mean the same thing to the user. |
| Keyword page | A no-AI fallback tour built from keyword search. |
| Catalogue | The single static JSON file with every listed repo and its issues. |
| Holdout | Eval cases kept aside and run once, so prompts are never tuned on them. |
| Data branch | The `data` git branch where the briefs job stores tours. |
