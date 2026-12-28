# web/ (React app)

The four-step journey: Pick, Understand, Build, Merge. Visual target: `../prototype/index.html` (v2).

## Stack

React 19, Vite 8, TypeScript (strict), Tailwind v4 with tokens in `src/index.css`, oxlint. In use since Phase 2: shadcn/ui-style components (`src/components/ui`, `components.json`), Motion through `LazyMotion` + `m.*` only, an SVG globe drawn from plain vector math (`src/lib/globe.ts`, D32), TanStack Query, Zod via `zod/mini`, lucide-react, Vitest + Testing Library. Shiki (lazy chunk, JavaScript regex engine) since Phase 3. Planned: Radix primitives, cmdk, Sonner.

## Rules

- Anonymous pages read static JSON (`/data/*.json`), never the API. Only logged-in features call the Spring Boot API, and only when the `fm_signed_in` hint cookie is set (`src/lib/auth.ts`, D22), so a visitor never wakes the sleeping server. The API is reached on the same origin (`/api`, Vite proxy locally, a Vercel rewrite in production).
- Parse every fetched payload with Zod before use. Data comes from strangers' repos and an LLM: never use `dangerouslySetInnerHTML`. Code is coloured in the browser by Shiki as tokens and rendered as React text nodes (`src/lib/highlight.ts`, D20).
- One primary action per screen. The journey stepper is always visible.
- Accessibility: keyboard reachable, visible focus, WCAG AA contrast, `prefers-reduced-motion` respected, a list view for the globe.
- Show honest states: loading, empty, error, and "waking up the server" for cold starts.
- Use `@/` imports. Zero lint warnings.
- Data contract: `public/data/catalog.json`, written by the API's `--firstmerge.job=export`. `SCHEMA_VERSION` in `src/lib/catalog.ts` must match `ExportJob.SCHEMA_VERSION`. The committed file is a real snapshot for local work; production regenerates it every sync.
- Briefs: `public/data/briefs/` (`ready.json`, one file per full tour, and `keyword/` pages for issues without one, D21), written by `ai/.../brief/batch.py`. `BRIEF_SCHEMA_VERSION` in `src/lib/brief.ts` must match `SCHEMA_VERSION` in `store.py`. The committed files are 7 real briefs and the keyword pages of 5 repos for local work (without the batch job's `index.json`, which the web app never reads); production takes them from the `data` branch.
- Routes: `/` (Pick), `/understand/<owner>/<repo>/<n>`, `/build/<owner>/<repo>/<n>`, `/merge`, `/u/<login>` and `/privacy` (`src/lib/route.ts`, no router library). `vercel.json` sends each of them to `index.html`. Every screen but Pick is a lazy chunk.
- Signed-in calls go through `api()` in `src/lib/auth.ts` (CSRF header, sleeping-server and ProblemDetail handling). Review text on the Merge screen is shown as plain text, never rendered as markdown or HTML. So is the review explainer's "In plain words" box (D24): LLM output, labelled as written by AI, with `names` in backticks as code-styled text nodes only.
- Profiles (`/u/<login>`, D25) read `/data/profiles/<login>.json`, never the API, so a shared link opens without waking the server. Only the owner, when signed in, also calls `/api/me/profile` for the preview and the public switch. Never commit `public/data/profiles/` (real users' data; git-ignored).
- Bundle budget: main chunk under 150 kB gzip. Import Motion components from `motion/react-m`, not `motion/react`'s `motion.*`, and Zod from `zod/mini`. Motion's animation features load after first paint (`src/lib/motion-features.ts`), which keeps about 26 kB out of the main chunk.
- Security headers live in `vercel.json` (D27): a CSP with no inline script, no inline styles and `connect-src 'self'`. Never add `'unsafe-inline'` or `'unsafe-eval'`; set styles through React's `style` prop (DOM, allowed), not `<style>` tags or HTML strings. Check a change with `npm run build && npx vite preview`, which serves the same headers.
- Deploy (D31): `.github/workflows/deploy.yml` builds the site with the Vercel CLI and adds the data (catalogue and profiles from the Sync artifact, briefs from the `data` branch). Never commit generated data for production. `vercel.json` sends `/api`, `/oauth2` and `/login/oauth2` to `https://__API_ORIGIN__`, filled in at deploy time; keep that list equal to the Vite dev proxy (a test checks it). Link previews use `public/og.png` and the Open Graph tags in `index.html`.
- The privacy page (`/privacy`, D28) is the contract with users: anything new that stores or sends user data (a cookie, browser storage, a field, a provider) updates that page in the same PR.
- Shared state that a link should reproduce (stacks, selected repo) lives in the URL query.
- Motion (D33): screen changes go through `navigate()`, which runs a view transition after `setPreloader` (in `App.tsx`) has loaded the next screen's chunk and static data; hovering a link prefetches the same. A new lazy screen goes into `chunks` in `App.tsx`. Preloading must never call the API. Every animation stops under reduced motion (`index.css`).

## Commands

```bash
npm ci
npm run dev
npm run lint && npm test && npm run build
```
