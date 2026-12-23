"""Small GitHub helpers shared by the curation tool and the eval builder.

The token comes from GITHUB_TOKEN, or from `gh auth token` when that is unset. It is
never printed, logged or written anywhere.
"""

from __future__ import annotations

import os
import subprocess
import sys
import time

import httpx

GRAPHQL_URL = "https://api.github.com/graphql"
RETRY_STATUS = {502, 503, 504}


def github_token() -> str:
    token = os.environ.get("GITHUB_TOKEN")
    if token:
        return token
    result = subprocess.run(["gh", "auth", "token"], capture_output=True, text=True, check=False)
    if result.returncode != 0 or not result.stdout.strip():
        sys.exit("Set GITHUB_TOKEN or log in with `gh auth login`.")
    return result.stdout.strip()


def client(user_agent: str, timeout: float = 60) -> httpx.Client:
    return httpx.Client(
        headers={"Authorization": f"Bearer {github_token()}", "User-Agent": user_agent},
        timeout=timeout,
        follow_redirects=True,
    )


def graphql(http: httpx.Client, query: str, variables: dict, attempts: int = 3) -> dict | None:
    """Runs one query and returns `data`, or None when the API keeps failing."""
    for attempt in range(attempts):
        response = http.post(GRAPHQL_URL, json={"query": query, "variables": variables})
        if response.status_code in RETRY_STATUS and attempt < attempts - 1:
            time.sleep(2 * (attempt + 1))
            continue
        response.raise_for_status()
        return response.json().get("data")
    return None
