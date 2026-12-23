---
name: verify
description: Run every FirstMerge check that CI runs (API tests, AI lint/format/tests, web lint/build, workflow lint, secret scan) and report pass/fail with counts. Use before opening a PR, after a large change, or when asked whether the project is green.
---

# Verify FirstMerge

Run from the repo root. Docker must be running (API tests use Testcontainers). Report each step as pass or fail with counts. Never hand back red work without saying so.

1. API:
   ```bash
   cd api && ./mvnw -B verify > /tmp/fm-api.log 2>&1; echo "exit $?"; tail -3 /tmp/fm-api.log
   grep -h "Tests run" target/surefire-reports/*.txt | awk -F'[ ,]+' '{t+=$3; f+=$5; e+=$7; s+=$9} END {print "tests",t,"failures",f,"errors",e,"skipped",s}'
   ```
2. AI:
   ```bash
   cd ai && uv sync --locked && uv run ruff check . && uv run ruff format --check . && uv run pytest -q
   ```
3. Web:
   ```bash
   cd web && npm ci && npm run lint && npm test && npm run build
   ```
   Lint must report zero warnings.
4. Secret scan over full history:
   ```bash
   docker run --rm -v "$PWD:/repo" ghcr.io/gitleaks/gitleaks:v8.24.3 git /repo --config /repo/.gitleaks.toml --redact --no-banner --exit-code 1
   ```
5. Only if `.github/` changed:
   ```bash
   docker run --rm -v "$PWD":/repo -w /repo rhysd/actionlint:latest -no-color
   ```

Summarise as a short table: check, result, counts. If something fails, show the shortest decisive error line and the likely fix.
