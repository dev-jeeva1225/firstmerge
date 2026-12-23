---
name: new-migration
description: Add a Flyway migration to the FirstMerge API safely - next version number, forward-only SQL, indexes, a Testcontainers test, and data-model notes. Use whenever the database schema or reference data changes.
---

# Add a Flyway migration

Applied migrations are immutable. A hook blocks edits to any migration that is on `origin/main`.

1. Next number: `ls api/src/main/resources/db/migration/` and take the highest `V<n>` + 1.
2. Create `V<n>__<snake_case_purpose>.sql`. Rules:
   - Forward-only and safe on a live database: add nullable columns or columns with defaults; backfill in batches; add `NOT NULL` in a later migration.
   - `CREATE INDEX` for every foreign key and every column used in a `WHERE` of a hot query.
   - Comment the why at the top.
   - No destructive change (`DROP`, type narrowing) without asking the user first.
3. Add or extend a test that boots the context with Testcontainers and asserts the new table, column or constraint.
4. Update the data model section in `PLAN.md` if the change is visible there.
5. Run `cd api && ./mvnw -B verify`.
6. Neon free has 1 GB: estimate row size times expected rows for new tables, and say the estimate in the PR.
