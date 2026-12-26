# Load test, 2026-12-26 12:09 UTC

API image (`api/Dockerfile`) limited to **1 CPU and 512 MB**. 60 repos and 1,309 open issues from web/public/data/catalog.json. Database: postgres:17-alpine in Docker on the same host (no network latency to Neon). Host: Darwin arm64.

## Start and memory

| Measure | Value |
|---|---|
| Container start to ready (readiness, database included) | 4 s |
| Memory when idle after start | 168.9 MiB |
| Peak memory, capacity run | 240.2 MiB |
| Peak memory, flood run | 178.0 MiB |
| Killed for memory | no |

## Capacity (rate limits off, up to 20 users)

175,590 requests at 1350.6 per second on average, 0.00% failed.

| Endpoint | Median | p95 | p99 | Max |
|---|---|---|---|---|
| `issues` | 2 ms | 65 ms | 73 ms | 109 ms |
| `repos` | 3 ms | 64 ms | 72 ms | 100 ms |
| `livez` | 0 ms | 2 ms | 61 ms | 72 ms |

## Flood (rate limits on, one client)

601 requests in 30 s from one client: 89 allowed, 512 refused with 429. Checks passed: 100% (every answer was 200 or 429, and every 429 had `Retry-After`).

| Answer | Median | p95 |
|---|---|---|
| 200 allowed | 6 ms | 11 ms |
| 429 refused | 2 ms | 4 ms |

## Thresholds

Targets set before the run. A crossed one is a result, not a failed run.

| Metric | Target | Result |
|---|---|---|
| capacity `http_req_duration{endpoint:issues}` | `p(95)<1000` | held |
| capacity `http_req_duration{endpoint:livez}` | `p(95)<1000` | held |
| capacity `http_req_duration{endpoint:repos}` | `p(95)<1000` | held |
| capacity `http_req_failed` | `rate<0.01` | held |
| flood `http_req_duration{status:200}` | `p(95)<5000` | held |
| flood `http_req_duration{status:429}` | `p(95)<5000` | held |
