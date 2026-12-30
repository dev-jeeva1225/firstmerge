# Accessibility check (Phase 5d, 2026-12-26)

How the journey was checked, and what is still open. DECISIONS D30.

These results are from 26 December 2026. The Pick globe (D32), page transitions and motion (D33) and the no-tour path to Build (D34) came later and are not covered.

## What was run

- **axe-core** (WCAG 2.0/2.1 A and AA, plus best practices) on every route: Pick (map and list), Understand (tour and keyword page), Build, Merge (signed out, empty, with PRs), profile (visitor and missing), the account menu, the share dialog and the privacy page. Desktop (1,280–1,440 px) and phone (390 px). Signed-in screens used mocked API answers.
- **Keyboard-only walkthrough:** Tab through each page, recording every stop. Each stop must have a visible focus ring, an accessible name, and be on screen. Pick to Understand was done with Tab and Enter only, and the tour with arrow keys.
- **Structure, as a screen reader reads it:** page title, `lang`, landmarks and their labels, heading order, live regions, and `aria-current` on the journey step.
- **Reduced motion:** with `prefers-reduced-motion: reduce`, no animation longer than 50 ms runs on Pick.

## Results

- axe: **0 violations** on every route at both widths, after one fix: two links inside sentences (privacy page, profile page) were told apart by colour only. They are now underlined.
- Keyboard:
  - The first Tab reaches "Skip to content", and Enter on it jumps to the main content.
  - All 110 Tab stops across 7 pages have a visible focus ring, a name, and are on screen.
  - Pick to Understand works with the keyboard only.
- Structure:
  - Each page has one H1, then H2s in order.
  - Landmarks are labelled ("Your journey", "Best match", "Tour stops").
  - Loading and result changes are announced through polite live regions.
  - The current step is marked with `aria-current="step"`.
- Reduced motion: no running animations.

## Still open

- **A pass with a real screen reader** (VoiceOver on macOS, NVDA on Windows). The structure checks above read the same tree a screen reader reads, but they do not hear the result. Ten minutes with VoiceOver (Cmd+F5): headings rotor, landmarks rotor, the tour with arrow keys, the delete dialog.
- **Re-run axe, the keyboard walkthrough and the reduced-motion check** on the current site (globe, paged list, motion, no-tour Build).
