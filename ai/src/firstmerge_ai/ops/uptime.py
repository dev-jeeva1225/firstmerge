"""Daily check of the live site and API (D29); exit code 1 when anything is wrong.

    uv run python -m firstmerge_ai.ops.uptime --site https://firstmerge-one.vercel.app \\
        --api https://firstmerge-api.onrender.com --out report.md

The Uptime workflow turns a failure into a GitHub issue and closes it once the checks pass.
One run a day wakes the sleeping API once (a few minutes of Render hours), so it is a check,
not a keep-alive.
"""

from __future__ import annotations

import argparse
import sys
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx

# The sync runs every 4 hours; three missed runs in a row mean the data job is broken.
CATALOG_MAX_AGE = timedelta(hours=12)
# A sleeping Render instance takes up to about a minute to answer.
API_TIMEOUT = 120.0


@dataclass(frozen=True)
class Check:
    name: str
    ok: bool
    detail: str


def _get(client: httpx.Client, url: str, timeout: float | None = None) -> httpx.Response | str:
    """The response, or a short error text: a check must never crash the whole run."""
    try:
        return client.get(url, timeout=timeout) if timeout else client.get(url)
    except httpx.HTTPError as error:
        return f"no answer ({type(error).__name__})"


def check_site(client: httpx.Client, site: str, now: datetime) -> list[Check]:
    site = site.rstrip("/")
    checks: list[Check] = []

    home = _get(client, f"{site}/")
    if isinstance(home, str):
        checks.append(Check("Home page", False, home))
    elif home.status_code != 200 or 'id="root"' not in home.text:
        checks.append(Check("Home page", False, f"HTTP {home.status_code}, app shell missing"))
    else:
        checks.append(Check("Home page", True, "HTTP 200"))
        csp = home.headers.get("content-security-policy", "")
        checks.append(
            Check(
                "Security headers",
                "frame-ancestors 'none'" in csp and "script-src 'self'" in csp,
                "CSP present" if csp else "no Content-Security-Policy header",
            )
        )

    privacy = _get(client, f"{site}/privacy")
    checks.append(
        Check(
            "Privacy page",
            not isinstance(privacy, str) and privacy.status_code == 200,
            _status(privacy),
        )
    )

    catalog = _get(client, f"{site}/data/catalog.json")
    checks.append(_catalog_check(catalog, now))
    return checks


def _catalog_check(response: httpx.Response | str, now: datetime) -> Check:
    name = "Catalogue data"
    if isinstance(response, str):
        return Check(name, False, response)
    if response.status_code != 200:
        return Check(name, False, f"HTTP {response.status_code}")
    try:
        body = response.json()
        generated = datetime.fromisoformat(body["generatedAt"].replace("Z", "+00:00"))
        repos = len(body["repos"])
    except (ValueError, KeyError, TypeError, AttributeError):
        return Check(name, False, "not a valid catalogue")
    age = now - generated
    hours = int(age.total_seconds() // 3600)
    if repos == 0:
        return Check(name, False, "no repos in the catalogue")
    if age > CATALOG_MAX_AGE:
        return Check(name, False, f"{hours} h old: the sync or export job is failing")
    return Check(name, True, f"{repos} repos, {hours} h old")


def check_api(client: httpx.Client, api: str) -> list[Check]:
    api = api.rstrip("/")
    live = _get(client, f"{api}/livez", timeout=API_TIMEOUT)
    checks = [
        Check("API live", not isinstance(live, str) and live.status_code == 200, _status(live))
    ]
    # Readiness includes the database, so this also catches a broken Neon connection.
    ready = _get(client, f"{api}/actuator/health/readiness", timeout=API_TIMEOUT)
    checks.append(
        Check(
            "API ready (database)",
            not isinstance(ready, str) and ready.status_code == 200,
            _status(ready),
        )
    )
    return checks


def _status(response: httpx.Response | str) -> str:
    return response if isinstance(response, str) else f"HTTP {response.status_code}"


def report(checks: list[Check], now: datetime) -> str:
    failed = [c for c in checks if not c.ok]
    title = "All checks passed." if not failed else f"{len(failed)} of {len(checks)} checks failed."
    lines = [title, "", "| Check | Result | Detail |", "|---|---|---|"]
    for c in checks:
        lines.append(f"| {c.name} | {'ok' if c.ok else 'FAILED'} | {c.detail} |")
    lines += ["", f"Checked at {now:%Y-%m-%d %H:%M} UTC."]
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--site", required=True, help="The web app's URL")
    parser.add_argument("--api", help="The API's own URL (optional)")
    parser.add_argument("--out", type=Path, help="Also write the report here")
    args = parser.parse_args(argv)

    now = datetime.now(UTC)
    headers = {"User-Agent": "firstmerge-uptime"}
    with httpx.Client(headers=headers, timeout=30, follow_redirects=True) as client:
        checks = check_site(client, args.site, now)
        if args.api:
            checks += check_api(client, args.api)
    text = report(checks, now)
    print(text)
    if args.out:
        args.out.write_text(text)
    return 0 if all(c.ok for c in checks) else 1


if __name__ == "__main__":
    sys.exit(main())
