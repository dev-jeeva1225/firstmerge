---
name: phase-close
description: Close a FirstMerge phase from PLAN.md - check its deliverables, verify, write the DECISIONS.md entry (what, why, alternatives, interview answer), update status and memory. Use when the user says a phase is done or asks to move to the next phase.
---

# Close a phase

1. Read the phase row in `PLAN.md` section 7. For each deliverable, show evidence: a file, a test, a CI run or a URL. List anything missing and ask whether to finish it or defer it.
2. Run the `verify` skill.
3. Append to `DECISIONS.md`:
   ```
   ## Phase <n> summary (<YYYY-MM-DD>)
   - **What:** what was built, in plain words.
   - **Why this way:** the main design choices.
   - **Alternatives considered:** and why they lost.
   - **What we learned:** surprises, measured numbers, mistakes caught.
   - **Interview:** a two-sentence answer the user can say out loud.
   ```
4. Update the status line at the top of `PLAN.md` and the "Status" line in `README.md`.
5. Ship with the `ship-pr` skill.
6. End with the next phase's first three tasks, so the user knows exactly what comes next.
