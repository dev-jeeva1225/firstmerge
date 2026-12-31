# Low-level design: the web app (`web/`)

The web app is a React 19 single-page app built with Vite 8 and served by Vercel. It runs the four-step journey (Pick, Understand, Build, Merge) plus a public profile page and a privacy page. Anonymous visitors only read static JSON files from the CDN: the catalogue, the tour files and public profiles. The app calls the Spring Boot API only for signed-in features, and only when the `fm_signed_in` hint cookie is set, so an anonymous visit never wakes the sleeping free-tier server. The API is reached on the same origin through a Vite proxy locally and a Vercel rewrite in production. There is no router library, no global store and no HTML rendering of fetched data. Every payload is parsed with Zod (`zod/mini`) before use, and all text from strangers or from an LLM is rendered as React text nodes. This document explains how each part works, so that a new engineer can own the frontend.

Related documents: [HLD.md](HLD.md) (the whole system), [LLD-api.md](LLD-api.md) (the Spring Boot API this app calls), [LLD-ai.md](LLD-ai.md) (how tours and review explanations are written), [LLD-pipelines.md](LLD-pipelines.md) (the jobs that write the static files), [DESIGN-DECISIONS.md](DESIGN-DECISIONS.md), [../../DECISIONS.md](../../DECISIONS.md) (the decision log, cited below as D-numbers) and [../ACCESSIBILITY.md](../ACCESSIBILITY.md).

## Contents

1. [Purpose and the core rule](#1-purpose-and-the-core-rule)
2. [Tech stack, build and bundle budget](#2-tech-stack-build-and-bundle-budget)
3. [Folder and module map](#3-folder-and-module-map)
4. [Routing](#4-routing)
5. [Data layer](#5-data-layer)
6. [Screens](#6-screens)
7. [Pick in depth: ranking, globe, list, best match](#7-pick-in-depth-ranking-globe-list-best-match)
8. [Auth on the client](#8-auth-on-the-client)
9. [Security](#9-security)
10. [Motion, design system and accessibility](#10-motion-design-system-and-accessibility)
11. [Testing](#11-testing)
12. [How to extend](#12-how-to-extend)
13. [Browser storage and cookies reference](#13-browser-storage-and-cookies-reference)
14. [System design concepts in this document](#14-system-design-concepts-in-this-document)

---

## 1. Purpose and the core rule

The web app turns precomputed data into one decision per screen:

| Step | Screen | Question it answers |
|---|---|---|
| 1 | Pick | Which issue should I open first, in a repo that replies to newcomers? |
| 2 | Understand | Which files and lines does this issue touch, and how does the code flow? |
| 3 | Build | How do I claim it and do the work myself? |
| 4 | Merge | Where is my PR, and what did the reviewer ask for? |
| - | Profile | Which PRs has this contributor merged? |
| - | Privacy | What is stored, and how do I delete it? |

### The core rule: static for visitors, API only when signed in

```mermaid
flowchart LR
    V["Browser"] -->|"GET /data/*.json (always)"| CDN["Vercel CDN: static files"]
    V -->|"/api/* only if fm_signed_in=1"| RW["Vercel rewrite (same origin)"]
    RW --> API["Spring Boot API on Render (sleeps when idle)"]
    V -->|"/oauth2/*, /login/oauth2/*"| RW
```

- **Anonymous reads are static.** The catalogue, tours, keyword pages and public profiles are JSON files under `/data/`. They are written by jobs (see [LLD-pipelines.md](LLD-pipelines.md)) and served by the CDN. No anonymous screen calls the API (D11, D14).
- **Signed-in calls are gated by a hint cookie.** The API sets a readable cookie `fm_signed_in=1` after login. It holds no secret; it only says "a session may exist". `hasSessionHint()` in `web/src/lib/auth.ts` reads it. Every API caller checks it first (D22):
  - `Header` mounts the lazy `Account` chunk only when the hint is set (`web/src/components/Header.tsx`).
  - `MergeScreen` runs its query with `enabled: signedIn` (`web/src/screens/MergeScreen.tsx`).
  - `ProfileScreen` asks `/api/me` only when signed in, and `/api/me/profile` only for the owner (`web/src/screens/ProfileScreen.tsx`).
  - `TrackForm` ("Sign in with GitHub to track it") and `PrivacyScreen` (`SignInLink`) show a sign-in link instead of calling the API without the hint.
- **Same origin.** The browser always calls relative paths (`/api/...`). Locally the Vite dev server proxies them to `http://localhost:8080` (`web/vite.config.ts`). In production `web/vercel.json` rewrites them to `https://__API_ORIGIN__/...`, and the deploy fills in the host (D31). So the session cookie is first-party, `SameSite=Lax` works, and the CSP can say `connect-src 'self'` (D22, D27).
- **Preloading never calls the API.** The preloader loads only code chunks and static tour files (`preload()` in `web/src/App.tsx`, D33).

Why: free Render services sleep after 15 minutes, and a cold start takes about a minute (D11; 99 s measured at 0.1 CPU in D30). A first visit must be instant, and the data changes only every few hours.

---

## 2. Tech stack, build and bundle budget

### Dependencies (`web/package.json`)

| Package | Version range | Used for |
|---|---|---|
| `react`, `react-dom` | ^19.3.1 | UI |
| `@tanstack/react-query` | ^5.108.9 | Fetching, caching, retries, mutations |
| `zod` | ^4.6.7 | Runtime validation, imported only as `zod/mini` |
| `motion` | ^15.0.3 | `LazyMotion` + `m.*` components, `AnimatePresence`, `useInView`, `useReducedMotion` |
| `shiki` | ^4.8.2 | Syntax tokens for tour snippets (lazy chunk, JavaScript regex engine) |
| `tailwindcss`, `@tailwindcss/vite` | ^4.3.5 | Styling, tokens in `src/index.css` |
| `class-variance-authority`, `clsx`, `tailwind-merge` | ^0.7.1, ^2.1.1, ^3.7.3 | shadcn/ui-style variants and `cn()` |
| `lucide-react` | ^1.96.0 | Icons |

Dev dependencies: `vite` ^8.4.5, `@vitejs/plugin-react` ^6.3.1, `typescript` ~7.1.2, `vitest` ^5.1.2, `jsdom` ^31.3.0, `@testing-library/react` ^16.3.3, `@testing-library/user-event` ^14.6.15, `@testing-library/jest-dom` ^8.0.0, `oxlint` ^1.98.0, `@types/*`.

There is no router library, no state library, no 3D library and no confetti library. Each was considered and rejected in D20, D26, D32 and D33.

### Scripts

| Command | What it runs |
|---|---|
| `npm run dev` | `vite`: dev server with the API proxy |
| `npm run build` | `tsc -b && vite build`: type check, then production build to `dist/` |
| `npm run lint` | `oxlint` (zero warnings is the rule, `web/CLAUDE.md`) |
| `npm test` | `vitest run` |
| `npm run preview` | `vite preview`: serves `dist/` with the production security headers |

### Build tooling

- `web/vite.config.ts`:
  - Plugins: React and Tailwind.
  - `@/` resolves to `web/src` (all imports use `@/`).
  - `server.proxy` forwards `/api`, `/oauth2` and `/login/oauth2` to `http://localhost:8080`.
  - `preview.headers` reads every header from `web/vercel.json`, so `vite preview` serves the same CSP as production (D27). The dev server does not, because Vite's hot reload injects inline scripts that the CSP would block.
- `web/vitest.config.ts` merges the Vite config and adds `environment: 'jsdom'`, `setupFiles: ['./src/test/setup.ts']`, `css: false`.
- `web/components.json` is the shadcn/ui config (style `new-york`, aliases to `@/components`, `@/lib/utils`).
- `web/index.html` holds the root `<div id="root">`, the module script, the description and the Open Graph and Twitter tags. The tags use the absolute production URL `https://firstmerge-one.vercel.app/` and `public/og.png` (1200×630, D31).

### Bundle budget and code splitting

The rule: **the main chunk stays under 150 kB gzip** (`web/CLAUDE.md`). Sizes recorded in the decision log: 144 kB after `zod/mini` and `LazyMotion` (D15), 149 kB with the tour screen split out (D20), 124 kB after Motion features moved after first paint (D22), 122.6 kB after d3-force was removed (D32).

Current size (measured with `npm run build` on 2026-12-29): the main chunk `dist/assets/index-*.js` is 392.2 kB raw and **124.4 kB gzip**. The `motion-features` chunk is 27.2 kB gzip, Shiki's `core` is 39.9 kB and its JavaScript regex engine 23.9 kB, all loaded later. Vite also warns that one chunk is over 500 kB raw: that is Shiki's `cpp` grammar (798 kB raw, 60.9 kB gzip), which loads only when a tour shows a C++ file.

How the budget is held:

| Technique | Where |
|---|---|
| Every screen except Pick is a lazy chunk | `chunks` and `lazy()` in `web/src/App.tsx` |
| The account widget is a lazy chunk, loaded only with the hint cookie | `lazy(() => import('./Account'))` in `web/src/components/Header.tsx` |
| Motion's animation features load after first paint | `<LazyMotion features={loadMotionFeatures} strict>` in `App.tsx`; `web/src/lib/motion-features.ts` re-exports `domAnimation` |
| Only `m.*` components, never `motion.*` | `import * as m from 'motion/react-m'` (`strict` makes a `motion.*` use throw) |
| Zod as `zod/mini` | every schema module |
| Shiki and each grammar are separate lazy imports | `web/src/lib/highlight.ts`, imported dynamically from `web/src/components/CodeView.tsx` |
| Shiki's JavaScript regex engine, not WebAssembly | avoids a 600 kB download (`highlight.ts`, D20) |
| The globe is plain SVG and vector math | `web/src/lib/globe.ts`, no three.js (D32) |
| Confetti is one canvas function of about 55 lines (140 pieces, 2.6 s) | `confetti()` in `web/src/lib/confetti.ts` (D26) |

---

## 3. Folder and module map

```
web/
  index.html            Root page, meta and Open Graph tags
  vite.config.ts        Plugins, @ alias, dev proxy, preview headers
  vitest.config.ts      jsdom test setup
  vercel.json           Rewrites (API + SPA routes) and security headers
  public/
    favicon.svg, og.png
    data/catalog.json            Committed snapshot for local work
    data/briefs/ready.json       Which issues have a tour or keyword page
    data/briefs/index.json       The batch job's own index. Git-ignored on `main`, copied in at deploy; the web app never reads it
    data/briefs/<owner>__<repo>/<n>.json          Full AI tours
    data/briefs/keyword/<owner>__<repo>/<n>.json  Keyword pages
    data/profiles/<login>.json   Production only; git-ignored by rule, never committed
  src/
    main.tsx, App.tsx, index.css
    screens/     One file per route, each with a test
    components/  Shared UI pieces
    components/ui/  shadcn/ui-style primitives
    lib/         Logic with no JSX: routing, data, auth, math
    test/        setup.ts, fixtures.ts
```

### Entry and shell

| File | Responsibility |
|---|---|
| `src/main.tsx` | Mounts `<App />` in `StrictMode`, imports `index.css` |
| `src/App.tsx` | `QueryClient`, `LazyMotion`, `MotionConfig`, lazy `chunks`, `preload()` + `setPreloader`, prefetch on intent, cursor glow, sign-in return, header, footer, the Pick wrapper with catalogue loading and error states |
| `src/index.css` | Tailwind import, design tokens (`@theme`), every animation and utility class, reduced-motion rules |

### Screens (`src/screens/`)

| File | Route | Responsibility |
|---|---|---|
| `PickScreen.tsx` | `/` | Stack chips, stats, Map/List/Newest switch, globe, list or newest issues, best-match panel, URL state |
| `UnderstandScreen.tsx` | `/understand/<owner>/<repo>/<n>` | Guided tour of a full brief or a keyword page; no-tour fallback |
| `BuildScreen.tsx` | `/build/<owner>/<repo>/<n>` | Claim comment to copy, six-step checklist, PR link form |
| `MergeScreen.tsx` | `/merge` | Tracked PRs as timelines, review text, plain-words explanation, refresh, stop, share, confetti |
| `ProfileScreen.tsx` | `/u/<login>` | Public profile from a static file; owner preview and share |
| `PrivacyScreen.tsx` | `/privacy` | What is stored, delete my data, maintainer opt-out |

### Components (`src/components/`)

| File | Responsibility |
|---|---|
| `Header.tsx` | Logo, the four-step journey stepper, "Data updated", sign-in link or lazy `Account` |
| `Account.tsx` | Default export (lazy). Loads `/api/me`, shows "Waking up the server…", the avatar account menu and sign out |
| `SignInLink.tsx` | Quiet "Sign in" link to `/oauth2/authorization/github`; saves the return path first |
| `StackChips.tsx` | Toggle buttons for the six stacks (`aria-pressed`) |
| `Globe.tsx` | The SVG globe: animation loop, drag, keyboard, dots, labels, flight paths, tooltip, legend |
| `NewestIssues.tsx` | Free issues of all matching repos by opened date, 20 a page (`NEWEST_PAGE_SIZE`) |
| `Pager.tsx` | Previous/Next, count and focus handling for the paged lists |
| `RepoList.tsx` | Accessible table of every matching repo, 20 a page (`LIST_PAGE_SIZE`) |
| `BestMatch.tsx` | Side panel: best issue card, "why it fits", primary action, paged "More in this repo" |
| `NumberTicker.tsx` | Counts a number up once it scrolls into view |
| `CodeView.tsx` | One cited snippet with line numbers, coloured by Shiki tokens as text nodes |
| `TrackForm.tsx` | "Paste your PR link": sign-in when signed out, validate and `POST /api/me/prs` when signed in |
| `ShareCard.tsx` | `ShareCard` (the merged-PR card) and `ShareDialog` (native `<dialog>` with public/private switch, LinkedIn, copy link) |
| `ui/button-variants.ts` | `buttonVariants` (cva): `primary` / `ghost`, `md` / `sm` |
| `ui/button.tsx` | `Button` wrapping `buttonVariants` |

### Library modules (`src/lib/`)

| File | Responsibility |
|---|---|
| `route.ts` | Routes, `parseRoute`, path builders, `navigate`, view transitions, `setPreloader`, `prefetch`, `useRoute`, `onLinkClick`, `pickPath` |
| `catalog.ts` | Catalogue schema, `SCHEMA_VERSION`, `STACKS`, `parseCatalog`, `fetchCatalog`, GitHub URL helpers |
| `brief.ts` | Brief, keyword page and `ready.json` schemas, `BRIEF_SCHEMA_VERSION`, `parseReady`, `NO_TOURS`, `briefKey`, `fetchReady`, `fetchTour`, `blobUrl`, `briefIssueUrl` |
| `profile.ts` | Profile schema, `PROFILE_SCHEMA_VERSION`, `fetchProfile` (static), `fetchMyProfile` / `setProfilePublic` (API), share helpers `profileUrl`, `linkedInShareUrl`, `daysToMerge` |
| `track.ts` | Tracked PR schema, `fetchTracked`, `trackPr`, `refreshPr`, `stopTracking`, `looksLikePrUrl` |
| `auth.ts` | Hint cookie, `fetchMe`, `api()` wrapper, `ServerAsleep`, `ApiError`, sign-in return path, `signOut`, `deleteMyData` |
| `health.ts` | `TIERS`, `tier()`, ranking, default repo, best issue, number formatting |
| `globe.ts` | Sphere placement, rotation, projection, grid, flight-path arcs, nearest repos |
| `layout.ts` | Globe canvas size, ecosystem `family()`, dot `radius()`, greedy `placeLabels()` |
| `colors.ts` | `TIER_COLOR` per tier |
| `urlState.ts` | Stacks, selected repo and the Newest view in the URL query, stacks in `localStorage` |
| `highlight.ts` | Shiki highlighter (lazy), language map, `tokenize()` |
| `confetti.ts` | Canvas confetti and the once-per-PR check (`fm_celebrated`) |
| `motion-features.ts` | Default export `domAnimation`, loaded after first paint |
| `utils.ts` | `cn()`, pointer helpers: `trackPointer`, `tiltPointer`, `untilt`, `magnetic` |
| `site.ts` | `REPO_URL`, `OPT_OUT_URL` |

---

## 4. Routing

There is no router library. Six routes and one dynamic path shape do not justify one (D20, D33). The whole router is `web/src/lib/route.ts`.

### Routes

| Path | `Route` value | Screen | Step shown in header |
|---|---|---|---|
| `/` (and any unknown path) | `{ name: 'pick' }` | `PickScreen` (main chunk) | 1 |
| `/understand/<owner>/<repo>/<n>` | `{ name: 'understand', repo, issue }` | `UnderstandScreen` (lazy) | 2 |
| `/build/<owner>/<repo>/<n>` | `{ name: 'build', repo, issue }` | `BuildScreen` (lazy) | 3 |
| `/merge` | `{ name: 'merge' }` | `MergeScreen` (lazy) | 4 |
| `/u/<login>` | `{ name: 'profile', login }` | `ProfileScreen` (lazy) | none |
| `/privacy` | `{ name: 'privacy' }` | `PrivacyScreen` (lazy) | none |

`STEP` in `App.tsx` maps a route to the header step index; profile and privacy use `-2`, which matches no step and no connector.

### `parseRoute(pathname)`

- Issue paths match `ISSUE_PATH`: `^/(understand|build)/<owner>/<repo>/<n>/?$`, where the owner is `[A-Za-z0-9][A-Za-z0-9-]{0,38}`, the repo `[A-Za-z0-9._-]{1,100}` (but not `.` or `..`), and the number `[1-9][0-9]{0,8}`.
- `/merge`, `/merge/`, `/privacy`, `/privacy/` match exactly.
- `PROFILE_PATH`: `^/u/([A-Za-z0-9-]{1,39})/?$`.
- Anything else falls back to Pick. An invalid path never throws.

Path builders: `understandPath(repo, n)`, `buildPath(repo, n)`, `MERGE_PATH`, `profilePath(login)`, `PRIVACY_PATH`.

### The host side

Every route must serve `index.html`. Vite does this in dev. In production `web/vercel.json` has a rewrite to `/index.html` for `/understand/:path*`, `/build/:path*`, `/merge`, `/u/:path*` and `/privacy`. `/` is `index.html` already. There is no catch-all rewrite, so in production a path outside this list is not served by the app. The Pick fallback applies to malformed paths under a listed prefix (such as `/understand/x`) and to local dev. The three API rewrites come first.

### Route state and `useRoute()`

- `useRoute()` uses `useSyncExternalStore` over a custom window event `fm:navigate`, with `window.location.pathname` as the snapshot, then runs `parseRoute`.
- `Shell` in `App.tsx` renders Pick directly, and every other screen inside `<Suspense fallback={<ScreenLoading />}>`.
- Issue screens are keyed by `` `${repo}#${issue}` `` and profiles by login, so moving between two issues remounts the screen and resets its local state.

### `navigate(path)`

1. Does nothing if `path` equals the current path and query.
2. If the current path is `/`, it saves `window.location.search` in `pickSearch` (see `pickPath` below).
3. Runs `transition(path, change)`, where `change` does `history.pushState`, dispatches `fm:navigate`, and scrolls to the top.

### View transitions and preloading

`transition(path, change)`:

- If the browser has no `document.startViewTransition`, the user prefers reduced motion, or `matchMedia` is missing (treated as reduced), it calls `change()` at once.
- Otherwise it calls the preloader for the target route, and waits for it or for `PRELOAD_WAIT_MS` (400 ms), whichever comes first. A failed preload is swallowed.
- Then it calls `startViewTransition`, runs `change` inside `flushSync`, and waits 40 ms with a timer, so a lazy screen that renders one task after its chunk resolves is in the new snapshot.

The CSS in `index.css` animates `::view-transition-old(root)` (fade up and out, 0.16 s) and `::view-transition-new(root)` (rise in, 0.34 s). The header has `view-transition-name: site-header` (class `vt-header`), so it stays still.

`setPreloader(fn)` lets `App.tsx` register what a screen needs without `route.ts` importing screens. `preload(route)` in `App.tsx`:

- Pick: nothing.
- Any other route: the screen's chunk from `chunks[route.name]()`.
- Understand and Build: also `queryClient.prefetchQuery(['tour', repo, issue], fetchTour)`, a static file.

### Prefetch on intent

`usePrefetchOnIntent()` in `App.tsx` listens on `document` for `pointerover` (passive) and `focusin`. For the closest `a[href^="/"]` (not `//`), it calls `prefetch(href)` once per href per session (a `Set` of seen hrefs). `prefetch()` runs the preloader and ignores errors; the screen retries when it opens.

### Links, back/forward and scroll

- In-app links are real `<a href>` elements with `onClick={onLinkClick}`. `onLinkClick` lets ctrl, cmd, shift, alt and middle clicks through (new tab), and calls `navigate()` for a plain left click.
- Back and forward: a `popstate` listener runs `transition(location.pathname, dispatch fm:navigate)`. The URL has already changed, so only the screen swap is animated.
- Scroll: `navigate` scrolls to the top. Back/forward does not change scroll in code.
- The header logo is a plain `<a href="/">` without `onLinkClick`, so it does a full page load.

### `pickPath()`: the way back to Pick

`pickPath()` returns `/` plus the query the visitor last had on Pick (for example `/?stacks=Java&repo=acme/app`). The "All issues" links on Understand, Build (no tour) and Privacy use it, and so do "pick an issue first" on Merge and "Find your first issue" on Profile, so the visitor returns to the same stacks and repo. `pickSearch` is a module variable: it is lost on a full page load.

### Sequence: a click from the best match to Understand

```mermaid
sequenceDiagram
    actor U as User
    participant L as Link (onLinkClick)
    participant R as route.ts
    participant A as App preload()
    participant Q as TanStack Query
    participant CDN as Static files
    participant B as Browser view transition

    U->>L: hover or focus
    L->>R: prefetch(href) via usePrefetchOnIntent
    R->>A: preloader(route)
    A->>CDN: import UnderstandScreen chunk
    A->>Q: prefetchQuery tour
    Q->>CDN: GET /data/briefs/owner__repo/n.json
    U->>L: click
    L->>R: navigate(path)
    R->>R: save pickSearch if on /
    Note over R: No view transitions or reduced motion: change() at once, skip the rest
    R->>A: preloader(route) again (chunk and fresh tour already cached)
    R->>R: wait for ready or 400 ms
    R->>B: startViewTransition(callback)
    B->>R: callback runs flushSync(pushState, fm:navigate, scrollTo top)
    R->>R: wait 40 ms (setTimeout)
    B-->>U: old page fades out, new page rises in
```

---

## 5. Data layer

### Static files

| URL | Written by | Read by | Schema |
|---|---|---|---|
| `/data/catalog.json` | API export job (`--firstmerge.job=export`, D14) | `fetchCatalog` (`lib/catalog.ts`) | `CatalogSchema` + `RepoSchema` |
| `/data/briefs/ready.json` | Brief batch job (`ai/.../brief/batch.py`) | `fetchReady` (`lib/brief.ts`) | `ReadySchema` |
| `/data/briefs/<owner>__<repo>/<n>.json` | Brief batch job | `fetchTour` | `BriefSchema` (`kind` absent or `full`) |
| `/data/briefs/keyword/<owner>__<repo>/<n>.json` | Brief batch job (D21) | `fetchTour` (fallback) | `KeywordSchema` (`kind: 'keyword'`) |
| `/data/profiles/<login lowercased>.json` | API export job (D25) | `fetchProfile` (`lib/profile.ts`) | `ProfileSchema` |

The repo-to-folder mapping replaces the first `/` with `__`. The batch job's `index.json` is never read by the web app (D20: it would cost every visitor about ten times the bytes of `ready.json`).

Committed data is for local work only. The repo commits a real catalogue snapshot, 7 full briefs and the keyword pages of 5 repos. Production takes the catalogue and profiles from the Sync artifact and the briefs from the `data` branch at deploy time (D31). Profiles are never committed: they are real users' data.

### Schema versions

| Constant | File | Must equal |
|---|---|---|
| `SCHEMA_VERSION = 1` | `lib/catalog.ts` | `ExportJob.SCHEMA_VERSION` in the API |
| `BRIEF_SCHEMA_VERSION = 1` | `lib/brief.ts` | `SCHEMA_VERSION` in `ai/.../brief/store.py` |
| `PROFILE_SCHEMA_VERSION = 1` | `lib/profile.ts` | `Profile.SCHEMA_VERSION` in the API (`api/.../profile/Profile.java`) |

Each is a `z.literal`, so a file from another version fails to parse. An old cached app never misreads a new file (D14). Change a version on both sides in the same PR.

### Schemas in detail

All schemas use `zod/mini` (functional `.check(...)` style).

**Catalogue (`lib/catalog.ts`)**

- Envelope: `schemaVersion` (literal), `generatedAt` (ISO datetime), `repos: unknown[]`.
- `RepoSchema`: `fullName` (regex `owner/repo`), `stack: string[]`, `description | null`, `stars ≥ 0`, `closedToOutsiders`, `medianFirstReplyHours | null (≥ 0)`, `newcomerMergeRate | null (0..1)`, `newcomerPrCount ≥ 0`, `score | null (0..100)`, `lastActivityAt | null`, `issues`.
- `IssueSchema`: `number > 0`, `title` (≤ 400), `labels`, `commentCount ≥ 0`, `claimed`, `createdAt`, `updatedAt`.
- `parseCatalog` parses the envelope strictly and each repo with `safeParse`. A bad repo is dropped and counted in `dropped`; the page still works. The Pick wrapper shows a note: "N repos were skipped because their data did not pass validation."
- `STACKS`: `Java`, `Spring Boot`, `Python`, `FastAPI`, `TypeScript`, `React`.

**Briefs (`lib/brief.ts`)**

- `BriefSchema` (full tour): `schemaVersion`, optional `kind: 'full'`, `repo`, `issue`, `title`, `commitSha` (40 hex), `promptVersion`, `provider`, `model`, `createdAt` (ISO with offset), `summary` (1..400 chars), `files` (1..4), `flow` (1..6 lines), `steps` (1..7 lines).
- `BriefFileSchema`: `path` (relative, no leading `/`, no `..` segment, ≤ 300), `role: 'change' | 'read'`, `startLine`, `endLine` (refined `endLine ≥ startLine`), `why`, `blobOid` (40 hex), `snippet` (≤ 80 lines of ≤ 400 chars).
- `KeywordSchema`: `schemaVersion`, `kind: 'keyword'`, `repo`, `issue`, `title`, `commitSha`, `createdAt`, `files` (1..5), each with `path`, `startLine`, `endLine` (same refine), `terms` (≤ 12, each ≤ 60 chars), `blobOid`, `snippet`.
- `ReadySchema`: `schemaVersion`, `briefs: string[]`, optional `keyword: string[]`. `parseReady` keeps only keys matching `owner/repo#n` and removes keyword keys that also have a full tour. Result: `Tours = { full: Set, keyword: Set }`.
- `fetchTour(repo, issue)` tries the full brief, then the keyword page, else returns `null`. It throws if the file's `repo` or `issue` differ from what was asked ("Tour does not match this issue").
- A 404, or a `text/html` response (a dev server or catch-all rewrite answering a missing file with `index.html`), means "no such file", not an error. `fetchReady` returns `NO_TOURS` in that case.
- `blobUrl()` builds a GitHub permalink to the cited lines at `commitSha`, with each path segment URL-encoded.

**Profiles (`lib/profile.ts`)**

- `ProfileSchema`: `schemaVersion`, `login` (`LOGIN` = `^[A-Za-z0-9-]{1,39}$`), `name | null` (≤ 255), `avatarUrl | null` (must start with `https://avatars.githubusercontent.com/`, ≤ 500), `firstMergedAt | null`, `merged` (≤ 50).
- `MergedPrSchema`: `repo`, `number`, `title` (≤ 310), `url` (must start with `https://github.com/`, ≤ 500), `createdAt`, `mergedAt`, `additions`, `deletions`, `changedFiles`, `reviews` (a count).
- `fetchProfile` refuses an invalid login without a request, lowercases the file name, treats 404 or HTML as "no profile", and returns `null` if the file's login differs.
- `MyProfileSchema` (API): `{ isPublic, profile }`.

**Tracked PRs (`lib/track.ts`, API only)**

- `TrackedPrSchema`: `id`, `repo`, `number`, `title`, `url` (GitHub only), `state: OPEN | MERGED | CLOSED`, `draft`, `reviewDecision | null`, `checks | null`, `issueNumber | null`, size fields, dates, `mergedBy | null`, `reviews` (≤ 20), `lastSyncedAt`.
- `ReviewSchema`: `author` (≤ 39), `state | null`, `at`, `body | null` (≤ 4100), `url | null`, `comments` (≤ 20, each `path | null` (≤ 300), `line | null`, `body | null` (≤ 4100), `url | null`), and `explanation`.
- `explanation` is `z.optional(z.catch(z.optional(ExplanationSchema), undefined))`: a malformed LLM explanation is dropped alone and never fails the PR list (D24). `ExplanationSchema`: `summary` (1..400) and up to 5 `actions` of `{ text, comment: positive int | null }`.
- `looksLikePrUrl()` mirrors the API's PR link check, so a typo is caught before a round trip.

**Me (`lib/auth.ts`)**: `MeSchema` = `login` (`^[A-Za-z0-9-]{1,39}$`), `name | null` (≤ 255), `avatarUrl | null` (must start with `https://`).

### TanStack Query

One `QueryClient` in `App.tsx`: `staleTime` 10 minutes, `retry: 2`, `refetchOnWindowFocus: false`.

| Query key | Fetcher | Source | Overrides | Used by |
|---|---|---|---|---|
| `['catalog']` | `fetchCatalog` | static | defaults | `Shell` in `App.tsx` on every route (header "Data updated", Pick); read from cache by `BuildScreen` |
| `['tours']` | `fetchReady` | static | `retry: 1` | `Pick` wrapper |
| `['tour', repo, issue]` | `fetchTour` | static | defaults | `UnderstandScreen`, `BuildScreen`, `preload()` |
| `['tokens', cacheKey, path, startLine]` | `tokenize` (Shiki) | in-browser | `staleTime: Infinity` | `CodeView` |
| `['profile', login lowercased]` | `fetchProfile` | static | defaults | `ProfileScreen` |
| `['me']` | `fetchMe` | API | `Account`: retry while `ServerAsleep` up to 6 times, every 10 s, `staleTime` 5 min. `ProfileScreen`: `enabled: signedIn`, otherwise defaults. `PrCard`: defaults (it is mounted only when signed in) | `Account`, `PrCard`, `ProfileScreen` |
| `['prs']` | `fetchTracked` | API | `enabled: signedIn`, retry while `ServerAsleep` up to 6 times, 10 s apart, `staleTime` 60 s | `MergeScreen` |
| `['my-profile']` | `fetchMyProfile` | API | `enabled: isOwner` on Profile; always on inside `ShareDialog` (opened only by a signed-in owner) | `ProfileScreen`, `ShareDialog` |

Mutations: `trackPr` (then invalidate `['prs']` and `navigate('/merge')`), `refreshPr` and `stopTracking` (both write the result into `['prs']` with `setQueryData`), `setProfilePublic` (writes `['my-profile']`).

`BuildScreen` reads the catalogue with `getQueryData(['catalog'])` and does not fetch it itself. `Shell` in `App.tsx` fetches it on every route, for the header's "Data updated", so it is usually in the cache soon after a direct visit to Build.

### Which file each screen reads

```mermaid
flowchart TB
    subgraph Static["Static files on the CDN"]
        CAT["/data/catalog.json"]
        READY["/data/briefs/ready.json"]
        BRIEF["/data/briefs/owner__repo/n.json"]
        KW["/data/briefs/keyword/owner__repo/n.json"]
        PROF["/data/profiles/login.json"]
    end
    subgraph Api["API (only with fm_signed_in)"]
        ME["GET /api/me"]
        PRS["/api/me/prs"]
        MYP["/api/me/profile"]
        DEL["DELETE /api/me"]
        OUT["POST /api/logout"]
    end
    Shell["Shell (every route)"] --> CAT
    Pick --> CAT
    Pick --> READY
    Understand --> BRIEF
    Understand -->|"if no brief"| KW
    Build --> BRIEF
    Build -->|"if no brief"| KW
    Build -.->|"cache only"| CAT
    Build -->|"TrackForm POST"| PRS
    Merge -->|"GET, POST, refresh, DELETE"| PRS
    Merge --> ME
    Merge -->|"ShareDialog GET, PUT"| MYP
    Profile --> PROF
    Profile -->|"if signed in"| ME
    Profile -->|"owner only, GET, PUT"| MYP
    Privacy -->|"delete"| DEL
    Header["Header / Account"] --> ME
    Header --> OUT
```

### Loading, empty and error states

| Situation | What the user sees | Where |
|---|---|---|
| Catalogue loading | Shimmering skeleton, `role="status"`, "Loading repos…" for screen readers | `Loading` in `App.tsx` |
| Catalogue failed | Alert card "Could not load the repo list" with "Try again" (`refetch`) | `Pick` in `App.tsx` |
| Some repos invalid | Amber note with the count of skipped repos | `Pick` in `App.tsx` |
| `ready.json` failed or missing | Pick still works, with no tours (`NO_TOURS`) | `Pick`, `fetchReady` |
| Lazy chunk loading | Skeleton that fades in only after 200 ms (`fade-in-late`) | `ScreenLoading` in `App.tsx` |
| Tour loading / failed / missing | Pulse skeleton / alert with "Try again" / "No tour for this issue yet" card | `UnderstandScreen` |
| API asleep | "Waking up the server…" (header) or "Waking up the server, about a minute…" (Merge) while retries run | `Account`, `MergeScreen` |
| API refused | The ProblemDetail `detail` text (`ApiError.message`) | `MergeScreen`, `TrackForm`, `ShareDialog`, `PrivacyScreen` |

---

## 6. Screens

### 6.1 Pick (`/`)

See section 7 for ranking and the globe. In short:

- **Shows:** "Step 1 · Pick", a headline that arrives word by word, three counters (`NumberTicker`): repos tracked, free beginner issues (unclaimed issues in repos not closed to outsiders), welcoming repos. Then stack chips, the Map/List/Newest switch, the globe, the list or the newest issues, and the best-match panel.
- **Reads:** `['catalog']` and `['tours']` (both static).
- **URL state:** `?stacks=Java,React&repo=owner/name&view=newest`, written with `history.replaceState` by `writeState` (`lib/urlState.ts`). Only a repo the page actually shows goes into the URL.
- **Local storage:** `fm.stacks` (comma-separated). A link that carries `stacks`, `repo` or `view` wins over the saved value, so a recipient sees what the sender saw. Storage errors are ignored (private modes).
- **View:** `map` by default, `list` when `(max-width: 767px)` matches. Map and List are local state, because the default depends on the screen. Newest is in the URL (`view=newest`), so a link and the Back button open it again.
- **Actions:** toggle a stack (a selection that the new filter hides is dropped), switch view, choose a repo (click, arrow keys, list button), follow the primary action in the best match.

### 6.2 Understand (`/understand/<owner>/<repo>/<n>`)

- **Reads:** `['tour', repo, issue]` from `fetchTour` (full brief first, keyword page second).
- **States:** loading skeleton; error card with "Try again"; `null` → "No tour for this issue yet" with "Start on this issue" (to Build) and "Read it on GitHub" (D34); data → the tour.
- **One view model for both kinds.** `toView()` maps either kind to a `View`:
  - Full brief: intro is the `summary`; each file becomes a stop headed "The fix likely goes here" (`role: change`, tagged "change") or "Read this to see how it works", with the model's `why`; `flow` and `steps` come from the brief.
  - Keyword page: an amber intro that says no AI was used and that one of the top three files was right about 6 times in 10 on past fixes; stops headed "The closest keyword match" / "Keyword match N" listing the matched `terms` as `<code>` text; no flow; `KEYWORD_STEPS` as generic "Before you start" steps.
- **Layout:** stops list (`nav`), code panel (`CodeView`) with path and line range, guide panel with a progress bar, the stop text, a permalink to the lines at the commit (`blobUrl`), and Back / Next stop buttons. Below: "How the code flows" (full tours only) and "Your plan" / "Before you start", with the one primary action "Next: claim it and build" to Build.
- **Keyboard:** `←` and `→` move between stops, unless a modifier is held or focus is in an input, textarea, select, contenteditable or the code scroller (`data-code-scroller`). Back keeps its place when hidden (`invisible`, `aria-hidden`, `tabIndex -1`), so Next never moves under the pointer.
- **Live region:** "Stop X of Y: path" in a `sr-only` `aria-live="polite"` element that sits outside the re-mounting block.
- **Honesty footer:** says an AI wrote the tour (and when), that every pointer was checked, and that it never writes the fix; or, for keyword pages, that no AI was used. "Report a wrong pointer" opens a prefilled GitHub issue with the commit and prompt version.
- **Document title:** `#<n> <repo> · Understand · FirstMerge`, restored on leave.
- **Back link:** "All issues" → `pickPath()`.

### 6.3 Build (`/build/<owner>/<repo>/<n>`)

- **Reads:** `['tour', repo, issue]` (for the title and to know whether a tour exists) and the cached `['catalog']` (title fallback, fetched by `Shell`, not by this screen).
- **Back link:** "Back to the code tour" when a tour exists; "All issues" (`pickPath()`) when the tour query succeeded with `null` (D34).
- **Claim card:** a fixed comment, "Hi! I would like to work on #N. My plan: [one sentence in your own words]. Is it OK if I take it?". The plan is left for the user (D23). "Copy comment" uses `navigator.clipboard`; the button shows "Copied" for 2 s, and a blocked clipboard leaves the text on screen to select. An `aria-live` region says "Comment copied".
- **Checklist:** six steps from `STEPS(issue, hasTour)`. Step 4 changes with `hasTour`: "Make the change in the files from the Understand step…" or "Find the code the issue talks about (search the repo…)…".
- **Local storage:** `fm_build:<owner>/<repo>#<n>`, a JSON array of booleans. A broken stored value is read as "nothing ticked". The write is not wrapped in `try`, unlike `urlState.ts`, so a browser that refuses storage throws on a tick.
- **Track section:** `TrackForm` (see section 8).
- **Document title:** `Build #<n> <repo> · FirstMerge`.

### 6.4 Merge (`/merge`)

- **Signed out:** a card "Sign in to see your pull requests" with `TrackForm` (which shows the sign-in button). No API call; a test checks this.
- **Signed in:** `['prs']` → `GET /api/me/prs`.
  - Pending: "Loading your pull requests…", or "Waking up the server, about a minute…" when the last failure was `ServerAsleep`.
  - Error: the `ApiError` message or "The server did not answer. Try again.", with "Try again".
  - Empty: "No pull requests tracked yet", a link to pick an issue, and `TrackForm`.
  - Data: one `PrCard` per PR, then "Track another pull request" (reveals a non-primary `TrackForm`).
- **PrCard timeline:** opened (size, linked issue, draft), checks (`SUCCESS`, `FAILURE`/`ERROR`, otherwise running), each review, merged ("by @user") or closed. `StateBadge`: Merged, Closed, Changes requested, Approved, Open.
- **Reviews:** the reviewer's body and inline comments are shown in `Said` blocks as plain text (`whitespace-pre-wrap`), numbered "Comment N · path:line" to match the explainer. Above them, `PlainWords` shows the LLM explanation, labelled "In plain words" and "Written by AI from the review. If they differ, the review wins." `WithNames` splits on backticks and renders odd parts as `<code>` text; nothing else is interpreted (D24).
- **Actions:** Refresh (open PRs only, `POST /api/me/prs/{id}/refresh`), Stop tracking (`DELETE /api/me/prs/{id}`), Share your merge (merged PRs, once `['me']` has loaded) → `ShareDialog`. Errors show inline as `role="alert"`.
- **Confetti:** when the list contains a merged PR this browser has not celebrated, `confetti()` runs once. IDs are stored in `fm_celebrated` (last 50) by `firstTimeMerged()`. Under reduced motion the IDs are still recorded, but nothing is drawn.
- **First merge:** the earliest `mergedAt` gets `first` on the share card ("First merged PR").
- **Document title:** `Your pull requests · Merge · FirstMerge`.

### 6.5 Profile (`/u/<login>`)

- **Visitors:** `['profile', login]` → `/data/profiles/<login>.json`. Never the API, so a shared link opens without waking the server (D25).
- **Owner:** if signed in, `['me']` is fetched. If the logins match (case-insensitive), `['my-profile']` → `GET /api/me/profile` gives the profile even when private.
- **States:** "Loading the profile…"; an error only if the static file failed and there is no owner data; "@login has no public profile yet" with a link to Pick; or the profile.
- **View:** avatar (hidden on load error), name, GitHub link, "open-source contributor since", three stats (merged PRs, projects, lines changed), the merged PRs newest first, a note that each PR was checked against GitHub. Visitors also get "Find your first issue".
- **OwnerBar:** says whether the profile is private, public, or public but not yet live (no static file yet: "goes live with the next update, within a few hours"). "Share" or "Share and make public" opens `ShareDialog` for the first merge.

### 6.6 Privacy (`/privacy`)

- **Static content** that states what is kept, for visitors, signed-in users, tracked PRs, the AI provider, public profiles, hosting and backups. It is the contract with users (D28). `UPDATED` holds the date shown.
- **API use:** only "Delete my data", and only when signed in. Signed out, it shows `SignInLink` instead.
- **Delete flow:** a ghost danger button opens `ConfirmDelete`, a native `<dialog>` opened with `showModal()` on mount. Focus starts on Cancel, so a stray Enter never deletes. Confirm calls `deleteMyData()` (`DELETE /api/me` with the CSRF header), clears the hint cookie, then does a full load to `/privacy?deleted=1`, so every cached query and the header forget the account. With `?deleted`, the page shows a confirmation and hides the delete button; the section's text stays.
- **Maintainers:** "Remove my repo" links to the opt-out issue template (`OPT_OUT_URL`).
- **Document title:** `Privacy · FirstMerge`.

---

## 7. Pick in depth: ranking, globe, list, best match

### 7.1 Tiers and ranking (`web/src/lib/health.ts`)

`tier(repo)`:

| Condition (checked in order) | Tier | Label | Colour (`lib/colors.ts`) |
|---|---|---|---|
| `closedToOutsiders` | `closed` | Closed to outsiders | `#56628f` |
| `score === null` | `unscored` | Not enough data (fewer than 3 newcomer PRs) | `#6cb6ff`, drawn hollow |
| `score >= 60` | `welcoming` | Welcoming | `#3ddc97` |
| `score >= 35` | `mixed` | Mixed record | `#f5b445` |
| otherwise | `cold` | Weak record | `#ff6b81` |

The tier names describe the overall record, not one cause, because the score blends merge rate and reply speed (D15 review).

`rankRepos(repos)` sorts by:

1. Tier order: welcoming, mixed, cold, unscored, closed.
2. Score, highest first (`null` as -1).
3. Number of open (unclaimed) issues, most first.
4. `fullName` alphabetically.

`defaultRepo(repos, stacks)` picks the suggestion when nothing is selected. Among repos matching the stacks, not closed and with at least one unclaimed issue, it takes the first in tier order **welcoming, mixed, unscored, cold**. An unknown repo is a better bet than one with a proven weak record. If none has work, it returns the top-ranked repo.

`bestIssue(repo, hasFullTour)` sorts unclaimed issues by:

1. Has a full AI tour first (D21).
2. Fewest comments (fewer comments usually means nobody is half-way through).
3. Most recently updated.

`newestIssues(repos)` lists unclaimed issues by `createdAt`, newest first. It skips repos closed to outsiders and keeps the 3 newest per repo (`NEWEST_PER_REPO`), so one busy repo cannot fill the list (D36).

`matchesStacks` is true when no stack is chosen or the repo shares at least one stack. `openIssues` filters out claimed issues.

Formatting helpers: `formatHours` ("~40 min", "~7 h", "~3 days"), `formatRate` ("90%"), `formatAgo` ("just now", "12 min ago", "5 h ago", "3 days ago").

### 7.2 Globe math (`web/src/lib/globe.ts`)

The globe is an orthographic projection of points on a unit sphere, drawn as SVG (D32). Every dot is a real SVG element with a name and a click handler.

**Ecosystems.** `family(repo)` in `lib/layout.ts`: `jvm` if the stack has Java or Spring Boot, else `python` if Python or FastAPI, else `web`. Each family has a region centre (`REGION`), 120° apart:

| Family | Longitude | Latitude | Label |
|---|---|---|---|
| `jvm` | -20 | 12 | Java · Spring |
| `python` | 100 | -14 | Python · FastAPI |
| `web` | 220 | 16 | TypeScript · React |

**Coordinates.** `fromLonLat(lon, lat)` gives `x = cos(lat)·sin(lon)`, `y = sin(lat)`, `z = cos(lat)·cos(lon)`. Longitude 0, latitude 0 is the front centre `(0, 0, 1)`.

**Choosing repos: `pickForGlobe(ranked, selected)`.** At most `GLOBE_MAX = 60`. If more match, it builds one ranked queue per family and takes one from each in turn until 60 are chosen, so one strong ecosystem cannot leave the others empty (the top 60 by score were all Python, D32). If a selected repo is not among them, it replaces the last-ranked chosen repo. The result keeps the ranked order.

**Placement: `placeOnGlobe(ranked, selected)`.** For the i-th repo of a family: `i = 0` sits at the region centre; otherwise `travel(centre, i · GOLDEN, SPACING · sqrt(i + 0.3))`. `GOLDEN` is 137.508° and `SPACING` is 6.8°. This is a sunflower (Vogel) spiral: the best repo is at the centre and the rest spiral outwards. `travel` moves along the sphere from a point by a bearing and an angular distance, using a local east/north frame. The same input always gives the same globe.

**Rotation.** `Rotation = { yaw, pitch }`. `rotate(v, r)` turns around the vertical axis by yaw, then around the x axis by pitch. `PITCH_LIMIT = 0.7` rad; `clampPitch` enforces it. `facing(v)` gives the rotation that brings a point to the front centre. `nearestYaw(from, to)` picks the short way round.

**Projection.** `project(v, rotation, cx, cy, radius)` returns `x = cx + r.x · radius`, `y = cy - r.y · radius`, `depth = r.z` (1 at front centre, 0 at the rim, -1 at the back) and `front = depth > 0.02`.

**Grid.** `GRID` is five parallels (latitude -60, -30, 0, 30, 60, sampled every 5° of longitude) and six half-meridians (longitude 0, 30, … 150, each from pole to pole, sampled every 5°), as point lists. `gridPath` draws only the points in front (depth > 0), starting a new segment after each hidden run.

**Flight paths.** `arcPoints(a, b, steps = 28)` does a spherical linear interpolation (slerp) from `a` to `b` and lifts the middle off the surface: `h = 1 + lift · sin(πt)`, with `lift = 0.06 + 0.16 · (ω/π)`, so longer arcs lift higher. `arcPath` keeps the points the viewer can see: in front (`z > 0`) or lifted past the outline (`hypot(x, y) > 1`). `chord(a, b)` is the straight-line distance. `nearest(from, all, count, minChord)` returns the closest repos, skipping any nearer than `minChord`.

### 7.3 The globe component (`web/src/components/Globe.tsx`)

- **Canvas:** viewBox 900×640 (`SKY_WIDTH`, `SKY_HEIGHT`), centre (450, 320), sphere radius `R = 292`. 80 fixed background stars; every fourth twinkles.
- **Which repos:** `placeOnGlobe(visible, outside)`, where `outside` is the selected repo only if it is not already in the usual 60. Any other selection leaves the globe unchanged.
- **One animation loop** (`requestAnimationFrame`), in priority order:
  1. While dragging: nothing; pointer moves set the rotation.
  2. Easing to a target: 14% of the remaining distance per frame, snapping when under 0.002 rad.
  3. Momentum after a drag: yaw += velocity, velocity × 0.94 per frame, until under 0.0004.
  4. Idle spin: yaw += `SPIN` (0.0017 rad per frame, about one turn a minute), and pitch eases towards 0.18. Paused while a mouse is over the globe or the SVG has focus, and never under reduced motion.
- **Selection turns the globe.** A new selection (click, keyboard, list, URL) sets a target of `facing(point)` with `nearestYaw`. Under reduced motion it jumps there at once.
- **Dots:** sorted back to front by depth. Size `radius(repo) = min(17, 5 + 2.2 · sqrt(open issues))`, scaled by `0.5 + 0.5 · depth`. Opacity `0.45 + 0.55 · depth` in front, `0.08` behind. Back dots get `pointer-events: none`. Unscored repos are hollow. The selected dot has a pulse ring. Front dots of the welcoming, mixed and weak tiers have a twinkling halo (not unscored, not closed). Each dot pops in once, best first (`pop-in`, delay `300 + rank × 18` ms).
- **Labels:** `placeLabels` (`lib/layout.ts`) names up to 5 front dots (depth > 0.35), greedily: the selected repo, the hovered repo, then rank order. A label that would overlap another label or another dot is skipped (the first is always placed). Labels are clamped to the canvas.
- **Region labels:** each family's label is projected 47° north of its centre, shown when depth > 0.15.
- **Flight paths:** from the selected repo to its 3 nearest repos at least 0.28 chord away, in the selected repo's tier colour (`arc-base` draws in, `arc-flow` pulses along). Every 2.6 s a "shot" arc flies between two random front repos (depth > 0.3) more than 0.5 chord apart. No shots under reduced motion.
- **Drag:** pointer down records the start. After 4 px (`DRAG_SLOP`) it captures the pointer and converts pixels to radians against the SVG's drawn width. Pitch is clamped. On release, momentum is kept only if the pointer moved in the last 80 ms, and never under reduced motion. A click after a drag does not select.
- **Keyboard:** the SVG is one tab stop (`role="application"`, `aria-roledescription="repo globe"`, a full `aria-label`). Arrow Right/Down select the next shown repo, Left/Up the previous, in rank order, wrapping.
- **Tooltip:** on mouse hover over a front dot: name, reply time and merge rate (or "Only N newcomer PRs in 90 days: not enough to judge yet", or "Only accepts PRs from its own team right now…"), free issues and stacks.
- **Footer:** colour legend from `TIERS`, and "drag to spin · click a dot · arrow keys work too", prefixed with "best 60 of N · " only when some matching repos are left out.

### 7.4 The list (`web/src/components/RepoList.tsx`)

- A real `<table>` with a caption: repo, first reply, newcomer PRs merged, free issues (hidden on small screens). Every matching repo, 20 a page (`LIST_PAGE_SIZE`).
- Each repo name is a `<button aria-pressed>` with the tier name in `sr-only` text. Names break after the `/` (`<wbr>` with `overflow-wrap: anywhere`, D26).
- It opens on the page that holds the selected repo. `PickScreen` keys it by the sorted stacks, so a new filter starts again.
- `Pager.tsx`, shared by the three paged lists (only when there is more than one page): Previous/Next with `sr-only` names, an `aria-live` "Showing repos X to Y of N", and focus moves to the other button when one becomes disabled at either end. A page change scrolls the list back to the top.
- The sticky header has `z-10` so animated rows do not paint over it.

### 7.5 Stack chips (`web/src/components/StackChips.tsx`)

Six toggle buttons in a group labelled "What do you know?". Each has `aria-pressed`; a tick grows in when on.

### 7.6 Best match (`web/src/components/BestMatch.tsx`)

- An `<aside aria-label="Best match">`. Except in the Newest view, it comes first in the DOM, so phones and screen readers reach it before the list; the grid moves it to the right column on desktop (D26). On wide screens it scrolls inside itself; it resets to the top when the repo changes.
- `tourOf(tours, repo, issue)` (`lib/brief.ts`, shared with the Newest view): `'full'`, `'keyword'` or `null` (claimed issues are always `null`).
- Cards, by case:
  - **Closed to outsiders:** "HIDDEN" card explaining the repo accepts only its team's PRs.
  - **Best issue exists:** "BEST MATCH FOR YOU" card (tilts towards the mouse, border beam) with three reasons: stack match, reply time and merge rate (or "too few newcomer PRs"), "Nobody has claimed it · N comments · opened X, updated Y". The primary action:
    - With a full tour or keyword page: "Understand this issue" → Understand, with a note on which kind it is and "Or open it on GitHub".
    - With neither: "Start on this issue" → Build, with "No code tour for this issue yet…" and "Read it on GitHub" as a side link (D34).
  - **No issues:** "NO ISSUES". **All claimed:** "ALL CLAIMED" ("Someone is assigned, has an open PR or asked to work on each one.").
- **More in this repo:** every other issue of the repo, claimed ones included, 5 a page (`PAGE_SIZE`), local state keyed by repo. Each links to Understand if it has any tour, else Build (a claimed issue always goes to Build, because `tourOf` returns `null` for it). Tags: `#n`, claimed/unclaimed, the opened date, "guided tour" for full tours. Same `Pager` as the list.
- **Announcement:** a `sr-only` `role="status"` line, such as "owner/repo: best issue #12, title", instead of a live region over the whole panel (D15 review).

### 7.7 Newest (`web/src/components/NewestIssues.tsx`)

- A `<section aria-label="Newest free issues">` with a list of links, 20 a page (`NEWEST_PAGE_SIZE`). Each row shows the title, repo and number, tier (dot, plus `sr-only` text), opened date, reply time when known, and "guided tour" for full tours.
- A row links to Understand if the issue has any tour, else to Build. The best-match panel stays beside it; in this view the list comes first in the DOM, so phones show it at once.
- `PickScreen` keys it by the sorted stacks, so a new filter starts again at page 1. The page is not in the URL, so Back from an issue returns to page 1.

---

## 8. Auth on the client

All of it is in `web/src/lib/auth.ts`. The session cookie is `HttpOnly`; the app never sees it. It reads only `fm_signed_in` and `XSRF-TOKEN`.

### Sign-in and return path

```mermaid
sequenceDiagram
    actor U as User
    participant W as Web app
    participant SS as sessionStorage
    participant API as API via rewrite
    participant GH as GitHub

    U->>W: click Sign in (SignInLink or TrackForm)
    W->>SS: rememberReturn(): fm_return = current path, unless /
    W->>API: GET /oauth2/authorization/github (full page)
    API->>GH: OAuth redirect, no scope
    GH->>API: /login/oauth2/code/github
    API-->>W: redirect to /, sets the session cookie and fm_signed_in=1
    W->>W: Shell effect: hasSessionHint()
    W->>SS: takeReturn() reads and removes fm_return
    W->>W: navigate(path) if it is a safe same-app path
```

- `takeReturn()` accepts only paths matching `^/[A-Za-z0-9/._?=&%-]*$` that do not start with `//`. This blocks open redirects.
- A failed login lands on `/?login=failed`. `Header` passes `failed` to `SignInLink`, which shows "Sign-in failed." (from the `sm` breakpoint up) and "Try again".
- The `XSRF-TOKEN` cookie comes from Spring Security's SPA CSRF mode (`csrf(c -> c.spa())` in `SecurityConfig`), not from the login redirect itself. The app does not assume it exists: `api()` asks `GET /api/me` first when it is missing.
- The API sets `fm_signed_in` with `Path=/`, `Secure`, `SameSite=Lax` and the session's lifetime as `Max-Age`.

### `fetchMe(signal)`

- `GET /api/me` with `credentials: 'same-origin'` and `Accept: application/json`. It does not use `api()`.
- Network error → `ServerAsleep` (unless aborted).
- 401 → clears the hint cookie and returns `null`.
- 502, 503, 504 → `ServerAsleep`.
- Other non-OK → `Error`. OK → parsed `Me`.

### `api(method, url, body?, signal?)`

The single wrapper for signed-in calls:

1. For non-GET calls without an `XSRF-TOKEN` cookie, it first calls `GET /api/me` so the server sets one.
2. Sends `Accept: application/json`, `Content-Type: application/json` when there is a body, and `X-XSRF-TOKEN` (decoded cookie value) for non-GET calls when the cookie exists. This is Spring Security's SPA CSRF mode (D22).
3. Network error → `ServerAsleep` (unless the caller aborted).
4. 502, 503, 504: if the response is JSON with a `detail` string (a ProblemDetail), it is the API's own error (for example GitHub did not answer) → `ApiError`. Otherwise a sleeping gateway → `ServerAsleep`.
5. 401 → clears the hint, throws `ApiError(401, 'Your session ended. Sign in again.')`.
6. Other non-OK → `ApiError(status, detail)` with `detail` cut to 300 characters, or `Request failed with HTTP <status>` when the body has no `detail`.
7. 204 → `null`; otherwise the JSON body (the caller parses it with Zod).

`ServerAsleep` drives the "waking up" states and the retry rules (`retry: (count, error) => error instanceof ServerAsleep && count < 6`, `retryDelay: 10_000`). `ApiError.message` is safe to show: it is the ProblemDetail `detail`, rate-limit refusals (429) included (D27).

### Account menu (`web/src/components/Account.tsx`)

- Loaded only when the hint is set. While `['me']` is pending, or retrying after `ServerAsleep`, it shows "Waking up the server…" with a spinner (no spin under reduced motion).
- If `fetchMe` returns `null` (session gone), it shows `SignInLink`. It shows the same link if the request fails for good, for example when the server is still asleep after the retries.
- Otherwise an avatar button (`aria-expanded`, `aria-controls`) opens a disclosure, not an ARIA menu: "My PRs", "Profile", "Privacy and data", "Sign out". Esc closes it and returns focus to the button; a pointer down outside closes it (D26).
- Sign out: `signOut()` sends `POST /api/logout` with the CSRF header if the cookie exists (a plain `fetch`, not `api()`; 401 also counts as signed out), clears the hint, and the menu sets `['me']` to `null`. A failure shows "Sign-out failed. Try again."

### Track a PR (`web/src/components/TrackForm.tsx`)

- Signed out: "Sign in with GitHub to track it" (calls `rememberReturn`), with a note that GitHub shares only the public profile.
- Signed in: a URL field. Submit checks `looksLikePrUrl` first and shows a hint on a bad link without calling the API. Then `POST /api/me/prs { url }`; on success it invalidates `['prs']` and navigates to `/merge`. Errors: the `ApiError` message, "The server is waking up. Try again in a minute." for `ServerAsleep`, or a generic message. The message element has `role="alert"` and is tied to the input with `aria-describedby`.

### Delete my data

`deleteMyData()` = `api('DELETE', '/api/me')` then clear the hint. `PrivacyScreen` then reloads to `/privacy?deleted=1` (see 6.6).

---

## 9. Security

### Headers (`web/vercel.json`, D27)

Applied to every path (`/(.*)`):

| Header | Value |
|---|---|
| `Content-Security-Policy` | `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https://avatars.githubusercontent.com; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests` |
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `DENY` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), payment=(), usb=()` |
| `Cross-Origin-Opener-Policy` | `same-origin` |

Rules that follow from the CSP:

- **No `'unsafe-inline'` and no `'unsafe-eval'`.** Never add them.
- **No inline styles in HTML.** Set styles through React's `style` prop or `element.style` (CSSOM). The CSP does not block DOM style changes. Never inject `<style>` tags or HTML strings.
- **No WebAssembly.** Shiki uses its JavaScript regex engine.
- **`connect-src 'self'`.** Every fetch goes to the same origin: static files and the rewritten API.
- **Images** only from the site and GitHub avatars. `avatarUrl` in `ProfileSchema` is checked for that prefix. `MeSchema` checks only for `https://`, so the CSP is what keeps the account avatar on GitHub's host.

`web/src/lib/headers.test.ts` checks part of this: `script-src 'self'`, no `unsafe-inline` or `unsafe-eval`, `frame-ancestors 'none'`, `object-src 'none'`, `connect-src 'self'`, and the values of `X-Content-Type-Options`, `X-Frame-Options` and `Referrer-Policy`. It does not check `Permissions-Policy` or `Cross-Origin-Opener-Policy`. `vite preview` serves every header from the same file, so the CSP can be tested in a real browser before deploy.

### Rewrites and `__API_ORIGIN__`

- `web/vercel.json` sends `/api/:path*`, `/oauth2/:path*` and `/login/oauth2/:path*` to `https://__API_ORIGIN__/...`.
- `.github/workflows/deploy.yml` (step "Point the API rewrites at Render") checks that the `API_ORIGIN` repository variable matches `^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$`, runs `sed -i "s/__API_ORIGIN__/${API_ORIGIN}/g" vercel.json`, then fails if any `__API_ORIGIN__` is left. This happens before `npm ci` and `vercel build --prod`.
- `headers.test.ts` checks that the three API rewrites exist with the right destinations, are the first three rewrites, and that `__API_ORIGIN__` appears exactly three times in the file (so it is filled in only at deploy time). The test holds its own copy of the three prefixes; it does not read `vite.config.ts`.

### Rendering untrusted text

- **Never `dangerouslySetInnerHTML`.** Data comes from strangers' repos and from an LLM.
- **Code snippets:** `tokenize()` returns `{ content, color, italic }` tokens; `CodeView` renders each token as a `<span>` text node with a `style` colour. No HTML from a brief or from Shiki reaches the DOM (D20). Highlighting errors fall back to plain lines.
- **Brief and keyword text** (`summary`, `why`, `flow`, `steps`, `terms`) is rendered as text. A test checks that brief text with markup stays text (`UnderstandScreen.test.tsx`).
- **Review text** (`body`, comment bodies) is plain text in a `<blockquote>`, never markdown or HTML (D23).
- **LLM explanations** are text; only backtick-delimited names become `<code>` text nodes (`WithNames`, D24).
- **Links** are built from validated parts: GitHub URLs from regex-checked `fullName` and numbers, `blobUrl` with encoded path segments, PR and review URLs that must start with `https://github.com/`. External links use `target="_blank" rel="noopener noreferrer"`.
- **Paths:** brief file paths cannot be absolute or contain `..`. Route parameters are regex-checked in `parseRoute`. Profile logins are checked before building a file URL.
- **Return path:** `takeReturn()` accepts only same-app paths.
- **Tours must match the URL:** `fetchTour` rejects a file whose `repo`/`issue` differ.

### Privacy rules in code

- Profiles are never committed (`web/CLAUDE.md`).
- `web/src/screens/PrivacyScreen.tsx` must change in the same PR as anything that stores or sends user data: a cookie, browser storage, a field, a provider (D28).

---

## 10. Motion, design system and accessibility

### Design tokens (`web/src/index.css`, `@theme`)

| Token | Value | Use |
|---|---|---|
| `--color-bg` / `--color-bg2` | `#070b18` / `#0d1326` | Page and inset backgrounds |
| `--color-card` / `--color-card2` | `#111a33` / `#16203f` | Cards, hover |
| `--color-line` / `--color-line2` | `#22305a` / `#2e3f74` | Borders |
| `--color-ink` / `--color-soft` / `--color-mute` | `#eaf0ff` / `#a3afd6` / `#8390bb` | Text levels |
| `--color-mint` / `--color-mint2` | `#3ddc97` / `#9af5cd` | Primary, focus rings |
| `--color-merge` | `#a371f7` | Merged |
| `--color-amber` | `#f5b445` | Warnings, "change" tags |
| `--color-danger` | `#ff6b81` | Delete |
| `--color-sky` | `#6cb6ff` | Links, info |
| `--color-closed` | `#56628f` | Closed repos |
| `--font-sans`, `--font-mono` | system stacks | No web fonts |
| `--ease-out-soft` | `cubic-bezier(0.2, 0.8, 0.2, 1)` | Most animations |

The theme is dark only (`color-scheme: dark`). Tailwind utilities use these names (`bg-card`, `text-mint`, `ease-out-soft`).

### Utility classes

| Class | Effect | Driven by |
|---|---|---|
| `card` | Gradient card with border and 18 px radius | CSS |
| `panel-scroll` | Thin scrollbar; bottom fade on wide screens | CSS |
| `rise` | Block rises in once; delay from `--d` | CSS, `style={{'--d': ...}}` |
| `word-in` | Headline word by word | CSS |
| `text-gradient` | Drifting gradient text | CSS |
| `spotlight` | Soft light under the pointer on a card | `trackPointer` sets `--mx`, `--my` |
| `shine` | Sheen sweep on the primary button hover | CSS |
| `tilt` | Card leans towards the mouse, max about 3° | `tiltPointer` / `untilt` set `--rx`, `--ry` (mouse only) |
| `magnetic` | Button pulled a little towards the mouse | `magnetic` handlers set `--tx`, `--ty` (mouse only) |
| `border-beam` | Light travelling round a card edge | CSS `@property --beam-angle` |
| `skeleton` | Shimmering placeholder | CSS |
| `fade-in-late` | Appears only after 200 ms | CSS |
| `aurora` | Three blurred lights drifting behind the page (26–32 s loops) | CSS, markup in `App.tsx` |
| `share-card` | Gradient background of the merged-PR card | CSS |
| `cursor-glow` | Page-wide light under the mouse | `useCursorGlow` sets `--cx`, `--cy` and `data-pointer="on"` on `<html>`, at most once a frame |
| `globe-in`, `pop-in`, `dot`, `halo`, `pulse-ring`, `star`, `tip-in` | Globe entrance, dot pop-in best first, hover scale, twinkle, selection ring, stars, tooltip | CSS |
| `arc-base`, `arc-flow`, `arc-shot` | Globe flight paths drawn with `pathLength=1` dashes | CSS |
| `flow-line` | Beam running down "How the code flows" | CSS |
| `stop-in`, `row-in`, `code-line` | Tour stop entrance, list rows, cited line hover | CSS |
| `breathe` | Current step in the header | CSS |
| `vt-header` | Keeps the header out of the page transition | CSS |

Motion (the library) is used only where React mounts and unmounts things: `AnimatePresence` for the Map/List/Newest swap and the best-match panel, and `m.li` entrances. Most motion is CSS transforms and opacity, so it stays on the compositor (D15). All enabled buttons get a small press (`scale: 0.97`) from a rule in `@layer base`, so a component's own `active:` utility wins. `buttonVariants` adds `active:scale-[0.97]` too.

### Reduced motion

Every animation must stop under `prefers-reduced-motion: reduce`:

- `index.css` sets every animation and transition to 0.01 ms, one iteration, no delay; removes view-transition animations; stops the skeleton shimmer and the aurora; hides the flow beam. `tilt` and `magnetic` exist only under `prefers-reduced-motion: no-preference`. The halo's resting opacity is set so a stopped animation does not leave a solid disc.
- `MotionConfig reducedMotion="user"` makes Motion follow the OS setting.
- `route.ts` skips the view transition.
- `Globe.tsx`: no idle spin, no momentum, no shot arcs; a selection turns at once. Flight paths are still drawn, without moving light (D33).
- `NumberTicker` shows the final value without counting.
- `confetti()` does nothing (and also when `matchMedia` is missing).
- Spinners use `motion-reduce:animate-none`.

### Accessibility

Rules from `web/CLAUDE.md` and D15, D26, D30:

- **Keyboard:** everything is reachable. A "Skip to content" link targets `#main`. The globe is one tab stop with arrow keys; the tour uses `←`/`→`; pagers move focus when a button disables; dialogs are native `<dialog>` (focus trap, Esc).
- **Focus:** every interactive element shows a focus ring. Buttons, inputs and most cards use a mint `focus-visible` outline; some plain links keep the browser's default ring.
- **Structure:** one `h1` per screen, labelled sections, `aria-current="step"` in the header stepper and the tour stops, `aria-pressed` on toggles, `role="status"` and `role="alert"` for loading and errors, `aria-live` regions placed outside re-mounting blocks.
- **The list is the accessible path:** the table shows every repo, it is the default on small screens, and it has the same selection as the globe.
- **Reading order:** the best match is first in the DOM, not moved with CSS `order` (D26). In the Newest view the list is first (D36).
- **Names:** the logo link text is `sr-only sm:not-sr-only`, never `display: none`. Icon-only buttons have `sr-only` names. Some external links carry an `sr-only` note such as "(opens GitHub)" or "(opens in a new tab)"; others rely on their visible text.
- **Checked on 26 December 2026, before the globe and motion work (D32, D33):** axe on every route at two widths with 0 violations, 110 Tab stops with a visible ring and a name, keyboard-only Pick to Understand (D30). Open items are in [../ACCESSIBILITY.md](../ACCESSIBILITY.md).

---

## 11. Testing

### Setup

- Vitest with jsdom (`web/vitest.config.ts`), Testing Library and `user-event`.
- `web/src/test/setup.ts`: jest-dom matchers; a stub `IntersectionObserver` (Motion's `useInView` needs one); a no-op `window.scrollTo`; `showModal`/`close` polyfills for `<dialog>`; after each test it cleans up, clears `localStorage` and resets the URL to `/`.
- `web/src/test/fixtures.ts`: `repo()` and `issue()` builders with sensible defaults, `CATALOG_REPOS`, `BUSY_REPO`, and JSON builders `briefJson()`, `keywordJson()`, `trackedPrJson()` and `profileJson()` shaped like the real producers' files.
- Tests sit next to the code they test.

### What the tests cover

| Test file | Behaviour checked |
|---|---|
| `lib/route.test.ts` | Parsing tour, Build and Merge paths; `pickPath` remembers Pick state; prefetch calls the preloader; navigation loads first, then runs inside a view transition; immediate change under reduced motion |
| `lib/headers.test.ts` | CSP on every path with no inline or eval script, no framing, no plugins, `connect-src 'self'`; `nosniff`, `DENY` and the referrer policy; rewrites for `/api`, `/oauth2` and `/login/oauth2` (the dev proxy's prefixes, listed in the test) point at `__API_ORIGIN__`, come first, and are the only places it appears |
| `lib/auth.test.ts` | API asked only with the hint; 401 clears the hint; sleeping server vs real error; bad `/api/me` data rejected; sign-out sends CSRF; return path used once and only inside the app; ProblemDetail message; sleeping gateway vs GitHub down |
| `lib/catalog.test.ts` | Valid repos kept, malformed repo dropped, unknown schema version rejected |
| `lib/brief.test.ts` | Brief parsing; permalinks at the commit with encoded paths; only well-formed `ready.json` keys; full tour wins over keyword |
| `lib/health.test.ts` | Closed beats any score; formatting; ranking order; default repo with free work; unknown over weak; least-discussed unclaimed issue; newest issues by opened date, unclaimed only, three per repo |
| `components/NewestIssues.test.tsx` | Newest first with repo and date; stack filter; tour or Build link; view in the URL; shared link beats saved stacks; paging; empty state; opened date in the best-match panel |
| `lib/globe.test.ts` | Front centre; facing within pitch limit; short way round; projection and back-face hiding; front-half grid; at most 60, on the unit sphere, no two on one spot, one region per family; round-robin selection; selected repo kept; arcs lift and hide behind the sphere; nearest repos |
| `lib/layout.test.ts` | `family()`; labels kept on the canvas and not overlapping |
| `lib/highlight.test.ts` | Extension map; tokens keep the exact text; Vue slice from `<script>` read as TypeScript; unknown languages plain |
| `lib/confetti.test.ts` | Once per merged PR; broken stored value survives; nothing drawn under reduced motion |
| `screens/PickScreen.test.tsx` | No-tour best issue goes to Build; best match before the map in reading order; stack filter in the URL; closed repo explained; hidden selection dropped; shared link beats saved stacks; storage refused; no issues; arrow keys on the map; panel scrolls to top; tour offered and preferred |
| `screens/UnderstandScreen.test.tsx` | Stops with real line numbers; flow, plan and Build link; brief text rendered as text; tab title set and restored; no-tour page; keyword fallback; HTML answer means missing; mismatched tour refused |
| `screens/BuildScreen.test.tsx` | Works without a tour; plan left to the user and sign-in before tracking; checklist ticks kept; link checked before the API, then tracks and opens Merge |
| `screens/MergeScreen.test.tsx` | Anonymous visitors never call the API; PR timeline; plain-words explanation as text; malformed explanation dropped but PR shown; share card; confetti and stop tracking |
| `screens/ProfileScreen.test.tsx` | Public profile from the static file, never the API; no profile; owner private preview made public from the share dialog; `daysToMerge` |
| `screens/PrivacyScreen.test.tsx` | No API call to read; confirm starts on Cancel and cancel sends nothing; delete with CSRF then reload; server message on refusal; confirmation after reload |
| `components/*.test.tsx` | Header sign-in states and account menu; `BestMatch` paging; `RepoList` paging and opening page; `Globe` max count, arrow keys, selected label, selection outside the best 60; `NumberTicker` never negative |

### Commands

```bash
cd web
npm ci
npm run lint && npm test && npm run build
npm run build && npx vite preview   # the production CSP and headers, in a real browser
```

jsdom does not run view transitions, real dialogs or a real CSP. D26 records a StrictMode double effect that closed the share dialog in a real browser while jsdom tests passed, so browser checks stay part of every UI change.

---

## 12. How to extend

### Add a screen

1. Add the variant to `Route` and a branch in `parseRoute` in `web/src/lib/route.ts`. Validate every parameter with a strict regex. Add a path builder.
2. Create `web/src/screens/NewScreen.tsx` with a named export, and a test next to it.
3. In `web/src/App.tsx`: add `chunks.new = () => import('@/screens/NewScreen')`, a `lazy()` wrapper, a `STEP` entry, and a render branch inside the `Suspense`. Because `preload()` uses `chunks[route.name]`, the chunk is preloaded on hover and before the transition with no extra code.
4. If the screen needs static data, prefetch it in `preload()` with the same query key the screen uses. **Never prefetch an API call.**
5. Add a rewrite to `/index.html` in `web/vercel.json` for the new path.
6. Set `document.title` in an effect and restore it on unmount, as the other screens do.
7. Use `onLinkClick` on every in-app link and `pickPath()` for "back to issues".
8. Run `npm run build` and check that the main chunk stays under 150 kB gzip.

### Add a data field

1. Add it to the producer (the API export job or the Python batch job; see [LLD-pipelines.md](LLD-pipelines.md)).
2. Add it to the Zod schema in `lib/catalog.ts`, `lib/brief.ts`, `lib/profile.ts` or `lib/track.ts`, with bounds (`maxLength`, regex, ranges). A new optional field can stay on the same schema version. A breaking change bumps the version on both sides in the same PR.
3. Render it as text. Build any URL from validated parts.
4. If the field is user data, or the change adds a cookie, browser storage key or provider, update `PrivacyScreen.tsx` in the same PR (D28).
5. Update `test/fixtures.ts` and add a parse test (valid and malformed).

### Add an animation

1. Prefer CSS in `index.css`, animating `transform` and `opacity` only. Use `--d` for delays.
2. Use Motion only for mount and unmount, through `m.*` from `motion/react-m`.
3. Make sure it stops under reduced motion. The global rule in `index.css` covers CSS animations. JavaScript loops (like the globe) must check `prefers-reduced-motion` themselves.
4. Pointer effects should check `pointerType === 'mouse'` and live under `@media (prefers-reduced-motion: no-preference)`.
5. Set dynamic values through `style` or CSS variables, never a `<style>` tag (CSP).

### Call a new API endpoint

1. Call it only through `api()` in `lib/auth.ts`, and parse the result with a Zod schema.
2. Gate the query with `enabled: hasSessionHint()` or only mount the caller when signed in.
3. Handle `ServerAsleep` (waking up, retry) and `ApiError` (show `message`).

### Keep the dev proxy and `vercel.json` equal

The API paths in `server.proxy` (`web/vite.config.ts`) and the `__API_ORIGIN__` rewrites (`web/vercel.json`) must list the same prefixes. `headers.test.ts` holds the list (`/api`, `/oauth2`, `/login/oauth2`) and fails if a rewrite is missing or out of order. To add a prefix, change all three places.

---

## 13. Browser storage and cookies reference

| Name | Kind | Set by | Holds | Read by |
|---|---|---|---|---|
| `fm_signed_in` | Cookie (readable; `Path=/`, `Secure`, `SameSite=Lax`) | API after login (and cleared by the API on logout); cleared by `auth.ts` on 401, sign-out and delete | `1`: a session may exist | `hasSessionHint()` |
| `XSRF-TOKEN` | Cookie (readable) | API | CSRF token, sent back as `X-XSRF-TOKEN` | `api()`, `signOut()` |
| `fm_session` | Cookie (`HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, 30 days) | API | Session id | never readable by the app |
| `fm.stacks` | `localStorage` | `writeState` (`lib/urlState.ts`) | Chosen stacks | `readStacks` |
| `fm_build:<owner>/<repo>#<n>` | `localStorage` | Build checklist | Ticked steps (JSON booleans) | Build checklist |
| `fm_celebrated` | `localStorage` | `firstTimeMerged` (`lib/confetti.ts`) | IDs of celebrated merged PRs (last 50) | `firstTimeMerged` |
| `fm_return` | `sessionStorage` | `rememberReturn` | Path to return to after sign-in | `takeReturn` (removes it) |

Query parameters: `stacks` and `repo` on Pick, `login=failed` after a failed sign-in, `deleted` on Privacy after a delete.

Only `urlState.ts` wraps every storage call in `try`. The Build checklist and `firstTimeMerged` read defensively (a broken value counts as empty) but call `localStorage.setItem` without a `try`.

---

## 14. System design concepts in this document

A learning aid. Each concept links to its entry in the shared [learning guide](../LEARNING.md).

| Concept | Where it shows up here | Why it matters |
|---|---|---|
| [C1. Client, server and HTTP](../LEARNING.md#c1-client-server-and-http) | Relative `fetch` calls, the Vite proxy and Vercel rewrites that make the API same-origin (sections 1, 9) | One origin keeps cookies first-party and the CSP strict. |
| [C2. Static content and CDNs](../LEARNING.md#c2-static-content-and-cdns) | Catalogue, tours and profiles are JSON files under `/data/` on Vercel's CDN (sections 1, 5) | Anonymous visits cost no server and load fast. |
| [C4. REST APIs and error contracts](../LEARNING.md#c4-rest-apis-and-error-contracts) | `api()` reads the ProblemDetail `detail` into `ApiError` (section 8) | A fixed error shape lets the UI show safe, useful messages. |
| [C5. Authentication, authorization and OAuth](../LEARNING.md#c5-authentication-authorization-and-oauth) | GitHub sign-in with no scope, the return path, `takeReturn()` (section 8) | Login without holding any token, and no open redirect. |
| [C6. Cookies and sessions](../LEARNING.md#c6-cookies-and-sessions) | `HttpOnly` session, readable `fm_signed_in` hint, `XSRF-TOKEN` (sections 8, 13) | A secret-free hint cookie lets the client decide when to call the API. |
| [C7. Caching](../LEARNING.md#c7-caching) | TanStack Query `staleTime`, prefetch on intent, `['tokens']` cached forever (sections 4, 5) | Repeat views and the next screen render without new requests. |
| [C8. Configuration and secrets](../LEARNING.md#c8-configuration-and-secrets) | `__API_ORIGIN__` filled in by the deploy workflow (section 9) | The API host is set per environment, not hard-coded. |
| [C9. Separating the read path from the write path](../LEARNING.md#c9-separating-the-read-path-from-the-write-path) | Reads come from static files; only signed-in actions go to the API (sections 1, 5) | The busy read path never depends on the sleeping server. |
| [C13. Pagination and cursors](../LEARNING.md#c13-pagination-and-cursors) | Client-side pages in `RepoList` (20) and "More in this repo" (5) (section 7) | Long lists stay short and keyboard-friendly. |
| [C15. Timeouts, retries and backoff](../LEARNING.md#c15-timeouts-retries-and-backoff) | Retry only on `ServerAsleep`, up to 6 times, 10 s apart; `PRELOAD_WAIT_MS` cap (sections 4, 8) | Retry what can recover, and never wait forever. |
| [C16. Validating data at trust boundaries](../LEARNING.md#c16-validating-data-at-trust-boundaries) | Every payload parsed with `zod/mini`; route and login regexes (sections 4, 5) | Data from strangers and LLMs is checked before it is used. |
| [C17. Data contracts and schema versioning](../LEARNING.md#c17-data-contracts-and-schema-versioning) | `SCHEMA_VERSION`, `BRIEF_SCHEMA_VERSION`, `PROFILE_SCHEMA_VERSION` as `z.literal` (section 5) | An old cached app refuses a new file instead of misreading it. |
| [C19. Web security: XSS, CSRF and CSP](../LEARNING.md#c19-web-security-xss-csrf-and-csp) | Strict CSP, text-only rendering, `X-XSRF-TOKEN` header (sections 8, 9) | Untrusted text cannot run as code, and forged requests fail. |
| [C24. Cold starts and scale to zero](../LEARNING.md#c24-cold-starts-and-scale-to-zero) | Hint cookie gate, "Waking up the server…" states (sections 1, 5, 8) | Visitors never wake the free server; signed-in users see why they wait. |
| [C25. Graceful degradation and fallbacks](../LEARNING.md#c25-graceful-degradation-and-fallbacks) | Bad repos dropped, `NO_TOURS`, keyword page fallback, plain code when Shiki fails, explanation dropped alone (sections 5, 6, 9) | One broken part never takes the page down. |
| [C27. Eventual consistency and freshness](../LEARNING.md#c27-eventual-consistency-and-freshness) | "Data updated X ago", profiles that go live "with the next update" (sections 6, 7) | The UI says how old the data is instead of pretending it is live. |
| [C30. Defense in depth](../LEARNING.md#c30-defense-in-depth) | Pipelines validate, the browser validates again, then renders as text under a CSP (section 9) | Each layer catches what another might miss. |
| [C38. Privacy by design](../LEARNING.md#c38-privacy-by-design) | Preferences stay in the browser, profiles never committed, `PrivacyScreen` as the contract (sections 9, 13) | Keep only what is needed, and say so plainly. |
