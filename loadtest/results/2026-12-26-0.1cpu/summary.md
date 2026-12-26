# Load test, 2026-12-26 12:06 UTC

API image (`api/Dockerfile`) limited to **0.1 CPU and 512 MB** (Render free). 60 repos and 1,309 open issues from web/public/data/catalog.json. Database: postgres:17-alpine in Docker on the same host (no network latency to Neon). Host: Darwin arm64.

## Start and memory

| Measure | Value |
|---|---|
| Container start to ready (readiness, database included) | 99 s |
| Memory when idle after start | 181.6 MiB |
| Peak memory, capacity run | 265.7 MiB |
| Peak memory, flood run | 215.3 MiB |
| Killed for memory | no |

## Capacity (rate limits off, up to 20 users)

3,197 requests at 24.6 per second on average, 0.00% failed.

| Endpoint | Median | p95 | p99 | Max |
|---|---|---|---|---|
| `issues` | 402 ms | 1,097 ms | 1,500 ms | 2,801 ms |
| `repos` | 398 ms | 1,003 ms | 1,707 ms | 2,501 ms |
| `livez` | 101 ms | 402 ms | 764 ms | 1,096 ms |

## Flood (rate limits on, one client)

556 requests in 30 s from one client: 90 allowed, 466 refused with 429. Checks passed: 100% (every answer was 200 or 429, and every 429 had `Retry-After`).

| Answer | Median | p95 |
|---|---|---|
| 200 allowed | 6,525 ms | 13,021 ms |
| 429 refused | 124 ms | 1,312 ms |

## Thresholds

Targets set before the run. A crossed one is a result, not a failed run.

| Metric | Target | Result |
|---|---|---|
| capacity `http_req_duration{endpoint:issues}` | `p(95)<1000` | **crossed** |
| capacity `http_req_duration{endpoint:livez}` | `p(95)<1000` | held |
| capacity `http_req_duration{endpoint:repos}` | `p(95)<1000` | **crossed** |
| capacity `http_req_failed` | `rate<0.01` | held |
| flood `http_req_duration{status:200}` | `p(95)<5000` | **crossed** |
| flood `http_req_duration{status:429}` | `p(95)<5000` | held |
