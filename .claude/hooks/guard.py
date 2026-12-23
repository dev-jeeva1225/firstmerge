#!/usr/bin/env python3
"""PreToolUse guard for FirstMerge.

Blocks (exit 2, reason on stderr, which Claude sees):
- reading or writing secret files (.env*, *.pem, private keys), except .env.example
- printing secret files through shell commands
- editing a Flyway migration that already exists on origin/main
- editing holdout eval sets (they must stay untouched to keep results honest)
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(os.environ.get("CLAUDE_PROJECT_DIR", Path(__file__).resolve().parents[2]))
SECRET_NAME = re.compile(r"(^|/)(\.env(\.[\w-]+)?|[^/]*\.pem|id_rsa[^/]*|[^/]*private[-_]key[^/]*)$")
SECRET_IN_SHELL = re.compile(
    r"\b(cat|less|more|head|tail|bat|grep|rg|sed|awk|strings|xxd|base64|cp|scp)\b[^|;&]*"
    r"(\.env(\.(?!example)[\w-]+)?\b(?!\.example)|\.pem\b|private[-_]key)"
)
MIGRATION = re.compile(r"(^|/)api/src/main/resources/db/migration/V[^/]+\.sql$")
HOLDOUT = re.compile(r"(^|/)evals/.*holdout[^/]*$")


def block(reason: str) -> None:
    print(f"Blocked by .claude/hooks/guard.py: {reason}", file=sys.stderr)
    sys.exit(2)


def relative(path: str) -> str:
    try:
        return str(Path(path).resolve().relative_to(ROOT.resolve()))
    except ValueError:
        return path


def on_origin_main(rel: str) -> bool:
    result = subprocess.run(
        ["git", "-C", str(ROOT), "cat-file", "-e", f"origin/main:{rel}"],
        capture_output=True,
        check=False,
    )
    return result.returncode == 0


def main() -> None:
    try:
        event = json.load(sys.stdin)
    except json.JSONDecodeError:
        return
    tool = event.get("tool_name", "")
    data = event.get("tool_input") or {}

    if tool == "Bash":
        command = data.get("command", "")
        if SECRET_IN_SHELL.search(command):
            block("this command would print a secret file. Never read .env files or keys.")
        return

    path = data.get("file_path") or data.get("notebook_path") or data.get("path") or ""
    if not path:
        return
    rel = relative(path)
    name_ok = rel.endswith(".env.example")
    if SECRET_NAME.search(rel) and not name_ok:
        block(f"{rel} is a secret file. Ask the user to edit it themselves.")
    if tool == "Read":
        return
    if MIGRATION.search(rel) and on_origin_main(rel):
        block(f"{rel} is already applied on origin/main. Add a new V<n>__ migration instead.")
    if HOLDOUT.search(rel):
        block(f"{rel} is a holdout eval set. Add new cases to the dev set only.")


if __name__ == "__main__":
    main()
