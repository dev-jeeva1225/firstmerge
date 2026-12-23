#!/usr/bin/env python3
"""PostToolUse formatter: runs ruff on Python files Claude just edited under ai/.

Never blocks. Lint problems that ruff cannot fix are printed for Claude to see.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(os.environ.get("CLAUDE_PROJECT_DIR", Path(__file__).resolve().parents[2]))


def main() -> None:
    try:
        event = json.load(sys.stdin)
    except json.JSONDecodeError:
        return
    path = (event.get("tool_input") or {}).get("file_path", "")
    if not path.endswith(".py"):
        return
    file = Path(path).resolve()
    ai = (ROOT / "ai").resolve()
    if ai not in file.parents:
        return
    run = ["uv", "run", "--project", str(ai), "--quiet", "ruff"]
    subprocess.run([*run, "format", "--quiet", str(file)], cwd=ai, check=False)
    lint = subprocess.run(
        [*run, "check", "--fix", "--quiet", str(file)], cwd=ai, capture_output=True, text=True
    )
    if lint.returncode != 0:
        print(lint.stdout[-2000:], file=sys.stderr)
        sys.exit(1)  # non-blocking: shows the remaining lint issues


if __name__ == "__main__":
    main()
