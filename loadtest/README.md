# Load test

Measures the API image (`api/Dockerfile`) under Render free's limits: 0.1 CPU and 512 MB. Data is the real committed catalogue (60 repos, 1,309 open issues). See DECISIONS D30.

```bash
loadtest/run.sh             # 0.1 CPU, 512 MB (Render free)
CPUS=1 loadtest/run.sh      # one full CPU, for comparison
```

Needs Docker only (k6 runs in a container). The script builds the image, starts Postgres 17 and the API on a private network (published on localhost only), seeds the data (`seed.py`), runs two tests, and removes the containers, volumes and network. The image `firstmerge-api:load` is kept for the next run.

| Test | Rate limits | What it shows |
|---|---|---|
| `capacity.js` | off | What one instance can serve: 1 to 20 users on the public catalogue endpoints |
| `flood.js` | on | One client sending 20 requests a second: what passes, what gets a 429, and what it costs |

Each run writes `results/<date>-<cpus>cpu/`: the k6 summaries (`capacity.json`, `flood.json`), `environment.json` (start time, memory) and `summary.md`, which the README quotes.

**Not tested here, on purpose:** Vercel's CDN (static JSON; their fair-use rules forbid load tests) and the real Render service (its free hours are shared with another project). The database runs next to the API, so Neon's network latency is not included.

The capacity run turns the rate limits off with `--firstmerge.rate-limits.enabled=false`. The API refuses to start with it unless the `loadtest` profile is active, and logs a warning when it is. Never set either in production.

`summary.md` lists each k6 threshold (targets set before the run) and whether it held. A crossed threshold is a result; any other k6 error fails the run.
