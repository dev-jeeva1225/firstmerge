---
name: run-local
description: Start FirstMerge locally (Postgres, Spring Boot API, FastAPI service, web app) and confirm each part is healthy. Use when asked to run, start or demo the app locally.
---

# Run FirstMerge locally

Never read or print `.env` files. If one is missing, tell the user to create it from `.env.example`.

1. Before starting anything, check ports 5432, 8080, 8000 and 5173 (`lsof -i :<port>`). If something already runs, reuse it; do not kill processes you did not start.
2. Postgres:
   ```bash
   docker run -d --name firstmerge-pg -e POSTGRES_USER=firstmerge -e POSTGRES_PASSWORD=firstmerge -e POSTGRES_DB=firstmerge -p 5432:5432 postgres:16-alpine
   ```
   (Reuse with `docker start firstmerge-pg` if it exists.)
3. API (background): `cd api && ./mvnw spring-boot:run`. GitHub login needs `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` in the user's own shell (a GitHub OAuth App with callback `http://localhost:5173/login/oauth2/code/github`); never ask for them in chat. Without them everything else works and sign-in fails cleanly. Ready when `curl -s localhost:8080/livez` returns `{"status":"ok"}`.
4. AI service (background): `cd ai && uv run uvicorn firstmerge_ai.main:app --port 8000`. Check `curl -s localhost:8000/livez`.
5. Web: `cd web && npm run dev` (port 5173).
6. Report the URLs and what is running. To stop: stop only the processes you started, then `docker stop firstmerge-pg`.
