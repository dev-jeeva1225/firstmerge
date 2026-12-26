#!/usr/bin/env bash
# Load test of the API image (DECISIONS D30): Render-like limits, real catalogue data, k6.
#
#   loadtest/run.sh            # 0.1 CPU and 512 MB, like Render free
#   CPUS=1 loadtest/run.sh     # the same with one full CPU, for comparison
#
# Writes loadtest/results/<date>-<cpus>cpu/ (capacity.json, flood.json, environment.json,
# summary.md). Needs Docker only. Every container, volume and network it starts is removed at
# the end; the built image (firstmerge-api:load) is kept so a second run skips the build.
set -euo pipefail

cd "$(dirname "$0")/.."
CPUS=${CPUS:-0.1}
PEAK=${PEAK:-20}
NAME=fm-load
OUT="loadtest/results/$(date -u +%Y-%m-%d)-${CPUS}cpu"
mkdir -p "$OUT"
work=$(mktemp -d)

cleanup() {
  [ -n "${sampler:-}" ] && kill "$sampler" 2>/dev/null || true
  docker rm -f -v "$NAME-api" "$NAME-db" >/dev/null 2>&1 || true
  docker network rm "$NAME" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

echo "Building the API image…"
docker build -q -t firstmerge-api:load api >/dev/null
docker network create "$NAME" >/dev/null
docker run -d --name "$NAME-db" --network "$NAME" \
  -e POSTGRES_USER=fm -e POSTGRES_PASSWORD=fm -e POSTGRES_DB=fm postgres:17-alpine >/dev/null
until docker exec "$NAME-db" pg_isready -U fm -d fm >/dev/null 2>&1; do sleep 1; done

# Starts the API with Render free's limits and prints the seconds until /livez answers.
start_api() {
  local limits=$1 started
  docker rm -f -v "$NAME-api" >/dev/null 2>&1 || true
  started=$(date +%s)
  # Published on localhost only: the capacity run has no rate limits.
  docker run -d --name "$NAME-api" --network "$NAME" -p 127.0.0.1:18080:8080 \
    --cpus "$CPUS" --memory 512m --memory-swap 512m \
    -e SPRING_DATASOURCE_URL="jdbc:postgresql://$NAME-db:5432/fm" \
    -e SPRING_DATASOURCE_USERNAME=fm -e SPRING_DATASOURCE_PASSWORD=fm \
    -e SPRING_PROFILES_ACTIVE=prod,loadtest \
    firstmerge-api:load "--firstmerge.rate-limits.enabled=$limits" >/dev/null
  until curl -fsS http://127.0.0.1:18080/actuator/health/readiness >/dev/null 2>&1; do
    if [ $(($(date +%s) - started)) -gt 300 ]; then
      docker logs "$NAME-api" | tail -20 >&2
      echo "The API was not ready after 300 s" >&2
      exit 1
    fi
    if [ -z "$(docker ps -q -f "name=$NAME-api")" ]; then
      docker logs "$NAME-api" | tail -20 >&2
      echo "The API container stopped" >&2
      exit 1
    fi
    sleep 1
  done
  echo $(($(date +%s) - started))
}

sample_memory() {
  while true; do
    docker stats --no-stream --format '{{.MemUsage}}' "$NAME-api" 2>/dev/null | awk '{print $1}' >>"$1"
    sleep 2
  done
}

run_k6() {
  docker run --rm --network "$NAME" -v "$PWD/loadtest:/loadtest" -v "$PWD/$OUT:/out" \
    -e BASE="http://$NAME-api:8080" -e OUT=/out -e PEAK="$PEAK" -e RATE="${RATE:-20}" \
    grafana/k6:latest run --quiet "/loadtest/$1" >/dev/null && return
  # 99 means a threshold was crossed: a result, written into summary.md. Anything else is an error.
  local status=$?
  if [ "$status" -ne 99 ]; then
    echo "k6 failed on $1 (exit $status)" >&2
    exit 1
  fi
}

echo "Capacity run (rate limits off)…"
startup=$(start_api false)
python3 loadtest/seed.py | docker exec -i "$NAME-db" psql -q -U fm -d fm -v ON_ERROR_STOP=1 >/dev/null
idle=$(docker stats --no-stream --format '{{.MemUsage}}' "$NAME-api" | awk '{print $1}')
sample_memory "$work/capacity-mem" & sampler=$!
run_k6 capacity.js
kill "$sampler"; sampler=""
restarts=$(docker inspect -f '{{.RestartCount}} {{.State.OOMKilled}}' "$NAME-api")

echo "Flood run (rate limits on)…"
start_api true >/dev/null
sample_memory "$work/flood-mem" & sampler=$!
run_k6 flood.js
kill "$sampler"; sampler=""

python3 - "$OUT" "$CPUS" "$startup" "$idle" "$work" "$restarts" <<'PY'
import json, re, subprocess, sys
from datetime import datetime, timezone
from pathlib import Path

out, cpus, startup, idle, work, restarts = sys.argv[1:]
def mib(text):
    m = re.match(r"([\d.]+)([KMG]i?B)", text.strip())
    if not m: return None
    n, unit = float(m[1]), m[2]
    return round(n / 1024 if unit.startswith("K") else n * 1024 if unit.startswith("G") else n, 1)
def peak(name):
    values = [mib(l) for l in Path(work, name).read_text().splitlines() if l.strip()]
    values = [v for v in values if v is not None]
    return max(values) if values else None
env = {
    "date": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
    "cpus": float(cpus), "memory_limit_mib": 512,
    "startup_to_ready_s": int(startup), "idle_memory_mib": mib(idle),
    "capacity_peak_memory_mib": peak("capacity-mem"), "flood_peak_memory_mib": peak("flood-mem"),
    "oom_killed": restarts.split()[1] == "true",
    "host": subprocess.run(["uname", "-sm"], capture_output=True, text=True).stdout.strip(),
    "database": "postgres:17-alpine in Docker on the same host (no network latency to Neon)",
    "data": "60 repos and 1,309 open issues from web/public/data/catalog.json",
}
Path(out, "environment.json").write_text(json.dumps(env, indent=1) + "\n")
PY
python3 loadtest/summary.py "$OUT"
echo "Results in $OUT"
