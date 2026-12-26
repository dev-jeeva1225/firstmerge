"""Writes summary.md for one load-test run from the k6 JSON and environment.json (D30).

    python3 loadtest/summary.py loadtest/results/<run>

The README quotes these files only (CLAUDE.md: honest numbers).
"""

from __future__ import annotations

import json
import sys
from pathlib import Path


def ms(value: float | None) -> str:
    return "–" if value is None else f"{value:,.0f} ms"


def trend(metrics: dict, name: str) -> dict:
    return metrics.get(name, {}).get("values", {})


def thresholds(metrics: dict) -> list[str]:
    """Every k6 threshold and whether it held, so a crossed one is never hidden."""
    rows = []
    for name, metric in sorted(metrics.items()):
        for rule, result in metric.get("thresholds", {}).items():
            rows.append(f"| `{name}` | `{rule}` | {'held' if result['ok'] else '**crossed**'} |")
    return rows


def main(run: Path) -> None:
    env = json.loads((run / "environment.json").read_text())
    cap = json.loads((run / "capacity.json").read_text())["metrics"]
    flood = json.loads((run / "flood.json").read_text())["metrics"]

    reqs = cap["http_reqs"]["values"]
    failed = cap["http_req_failed"]["values"]["rate"]
    lines = [
        f"# Load test, {env['date']}",
        "",
        f"API image (`api/Dockerfile`) limited to **{env['cpus']:g} CPU and "
        f"{env['memory_limit_mib']} MB**{' (Render free)' if env['cpus'] == 0.1 else ''}. "
        f"{env['data']}. Database: {env['database']}. Host: {env['host']}.",
        "",
        "## Start and memory",
        "",
        "| Measure | Value |",
        "|---|---|",
        "| Container start to ready (readiness, database included) | "
        f"{env['startup_to_ready_s']} s |",
        f"| Memory when idle after start | {env['idle_memory_mib']} MiB |",
        f"| Peak memory, capacity run | {env['capacity_peak_memory_mib']} MiB |",
        f"| Peak memory, flood run | {env['flood_peak_memory_mib']} MiB |",
        f"| Killed for memory | {'yes' if env['oom_killed'] else 'no'} |",
        "",
        f"## Capacity (rate limits off, up to {cap['vus_max']['values']['max']:.0f} users)",
        "",
        f"{reqs['count']:,.0f} requests at {reqs['rate']:.1f} per second on average,"
        f" {failed * 100:.2f}% failed.",
        "",
        "| Endpoint | Median | p95 | p99 | Max |",
        "|---|---|---|---|---|",
    ]
    for endpoint in ("issues", "repos", "livez"):
        t = trend(cap, f"http_req_duration{{endpoint:{endpoint}}}")
        lines.append(
            f"| `{endpoint}` | {ms(t.get('med'))} | {ms(t.get('p(95)'))} | {ms(t.get('p(99)'))} "
            f"| {ms(t.get('max'))} |"
        )
    passed = flood.get("passed", {}).get("values", {}).get("count", 0)
    refused = flood.get("refused", {}).get("values", {}).get("count", 0)
    ok = trend(flood, "http_req_duration{status:200}")
    no = trend(flood, "http_req_duration{status:429}")
    checks = flood.get("checks", {}).get("values", {})
    lines += [
        "",
        "## Flood (rate limits on, one client)",
        "",
        f"{passed + refused:,.0f} requests in 30 s from one client: {passed:,.0f} allowed,"
        f" {refused:,.0f} refused with 429. Checks passed: {checks.get('rate', 0) * 100:.0f}%"
        " (every answer was 200 or 429, and every 429 had `Retry-After`).",
        "",
        "| Answer | Median | p95 |",
        "|---|---|---|",
        f"| 200 allowed | {ms(ok.get('med'))} | {ms(ok.get('p(95)'))} |",
        f"| 429 refused | {ms(no.get('med'))} | {ms(no.get('p(95)'))} |",
        "",
        "## Thresholds",
        "",
        "Targets set before the run. A crossed one is a result, not a failed run.",
        "",
        "| Metric | Target | Result |",
        "|---|---|---|",
        *[f"| capacity {r[2:]}" for r in thresholds(cap)],
        *[f"| flood {r[2:]}" for r in thresholds(flood)],
        "",
    ]
    (run / "summary.md").write_text("\n".join(lines))
    print("\n".join(lines))


if __name__ == "__main__":
    main(Path(sys.argv[1]))
