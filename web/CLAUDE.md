# web/ (React app)

The four-step journey: Pick, Understand, Build, Merge. Visual target: `../prototype/index.html` (v2).

## Stack

React 19, Vite 8, TypeScript (strict), Tailwind v4 with tokens in `src/index.css`, oxlint. In use since Phase 2: shadcn/ui-style components (`src/components/ui`, `components.json`), Motion through `LazyMotion` + `m.*` only, d3-force (static layout in `src/lib/layout.ts`), TanStack Query, Zod via `zod/mini`, lucide-react, Vitest + Testing Library. Planned: Radix primitives, cmdk, Sonner, Shiki output.

## Rules

- Anonymous pages read static JSON (`/data/*.json`), never the API. Only logged-in features call the Spring Boot API.
- Parse every fetched payload with Zod before use. Data comes from strangers' repos: never use `dangerouslySetInnerHTML` except for the pipeline's pre-highlighted code, which is generated server-side from escaped tokens.
- One primary action per screen. The journey stepper is always visible.
- Accessibility: keyboard reachable, visible focus, WCAG AA contrast, `prefers-reduced-motion` respected, a list view for the constellation.
- Show honest states: loading, empty, error, and "waking up the server" for cold starts.
- Use `@/` imports. Zero lint warnings.
- Data contract: `public/data/catalog.json`, written by the API's `--firstmerge.job=export`. `SCHEMA_VERSION` in `src/lib/catalog.ts` must match `ExportJob.SCHEMA_VERSION`. The committed file is a real snapshot for local work; production regenerates it every sync.
- Bundle budget: main chunk under 150 kB gzip. Import Motion components from `motion/react-m`, not `motion/react`'s `motion.*`, and Zod from `zod/mini`.
- Shared state that a link should reproduce (stacks, selected repo) lives in the URL query.

## Commands

```bash
npm ci
npm run dev
npm run lint && npm test && npm run build
```
