# web/ (React app)

The four-step journey: Pick, Understand, Build, Merge. Visual target: `../prototype/index.html` (v2).

## Stack

React 19, Vite 8, TypeScript (strict), Tailwind v4 with tokens in `src/index.css`, oxlint. From Phase 2: shadcn/ui (Radix), Motion, Magic UI pieces, d3-force, cmdk, Sonner, TanStack Query, Zod, Vitest + Testing Library.

## Rules

- Anonymous pages read static JSON (`/data/*.json`), never the API. Only logged-in features call the Spring Boot API.
- Parse every fetched payload with Zod before use. Data comes from strangers' repos: never use `dangerouslySetInnerHTML` except for the pipeline's pre-highlighted code, which is generated server-side from escaped tokens.
- One primary action per screen. The journey stepper is always visible.
- Accessibility: keyboard reachable, visible focus, WCAG AA contrast, `prefers-reduced-motion` respected, a list view for the constellation.
- Show honest states: loading, empty, error, and "waking up the server" for cold starts.
- Use `@/` imports. Zero lint warnings.

## Commands

```bash
npm ci
npm run dev
npm run lint && npm run build
```
