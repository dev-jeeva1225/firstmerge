"""Times the API's cold start on Render (D31): run by hand after the service has slept.

    uv run python -m firstmerge_ai.ops.coldstart --api https://firstmerge-api.onrender.com \\
        --idle-minutes 30 --out ../loadtest/results/coldstart.jsonl
    uv run python -m firstmerge_ai.ops.coldstart --summary ../loadtest/results/coldstart.jsonl

Render holds a request to a sleeping service until it is up, so the time of the first `/livez`
is the server's wake-up. Readiness then checks the database, which wakes Neon if it slept too.
Each run appends one line; `--summary` writes the table the README quotes. Never schedule this:
it is a measurement, not a keep-alive.
"""

from __future__ import annotations

import argparse
import json
import statistics
import sys
import time
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path

import httpx

# Vercel's proxy waits 120 s for the first byte; a wake-up longer than that is a failed sign-in.
TIMEOUT = 180.0


def _timed(client: httpx.Client, url: str, clock: Callable[[], float]) -> tuple[float, str]:
    start = clock()
    try:
        status = str(client.get(url, timeout=TIMEOUT).status_code)
    except httpx.HTTPError as error:
        status = type(error).__name__
    return round(clock() - start, 2), status


def measure(client: httpx.Client, api: str, clock: Callable[[], float] = time.perf_counter) -> dict:
    api = api.rstrip("/")
    livez_s, livez = _timed(client, f"{api}/livez", clock)
    ready_s, ready = _timed(client, f"{api}/actuator/health/readiness", clock)
    return {"livez_s": livez_s, "livez": livez, "readiness_s": ready_s, "readiness": ready}


def summary(lines: list[dict]) -> str:
    ok = [line for line in lines if line["livez"] == "200" and line["readiness"] == "200"]
    if not ok:
        return "No successful cold-start runs yet.\n"
    wake = [line["livez_s"] for line in ok]
    total = [line["livez_s"] + line["readiness_s"] for line in ok]
    rows = [
        f"Cold starts measured: {len(ok)} of {len(lines)} runs answered.",
        "",
        "| Measure | Median | Max |",
        "|---|---|---|",
        f"| Server wake-up (`/livez`) | {statistics.median(wake):.0f} s | {max(wake):.0f} s |",
        f"| Until ready (database too) | {statistics.median(total):.0f} s | {max(total):.0f} s |",
        "",
    ]
    return "\n".join(rows)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--api", help="The API's own URL")
    parser.add_argument("--idle-minutes", type=int, help="How long the API had no traffic")
    parser.add_argument("--out", type=Path, help="Append the result to this JSON lines file")
    parser.add_argument("--summary", type=Path, help="Print the table for a results file")
    args = parser.parse_args(argv)

    if args.summary:
        lines = [json.loads(line) for line in args.summary.read_text().splitlines() if line]
        sys.stdout.write(summary(lines))
        return 0
    if not args.api or args.idle_minutes is None:
        parser.error("--api and --idle-minutes are required to measure")

    with httpx.Client(follow_redirects=False) as client:
        result = measure(client, args.api)
    result = {
        "at": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "idle_minutes": args.idle_minutes,
        **result,
    }
    print(json.dumps(result))
    if args.out:
        with args.out.open("a") as file:
            file.write(json.dumps(result) + "\n")
    return 0 if result["livez"] == "200" and result["readiness"] == "200" else 1


if __name__ == "__main__":
    raise SystemExit(main())
