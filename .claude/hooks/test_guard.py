#!/usr/bin/env python3
"""Tests for guard.py. Run: python3 .claude/hooks/test_guard.py"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import unittest
from pathlib import Path

HOOKS = Path(__file__).resolve().parent
ROOT = HOOKS.parents[1]


def run(event: dict) -> int:
    return subprocess.run(
        [sys.executable, str(HOOKS / "guard.py")],
        input=json.dumps(event),
        text=True,
        capture_output=True,
        env={**os.environ, "CLAUDE_PROJECT_DIR": str(ROOT)},
        check=False,
    ).returncode


def file_event(tool: str, rel: str) -> dict:
    return {"tool_name": tool, "tool_input": {"file_path": str(ROOT / rel)}}


def bash(command: str) -> dict:
    return {"tool_name": "Bash", "tool_input": {"command": command}}


class GuardTest(unittest.TestCase):
    def test_blocks_secret_files(self) -> None:
        for rel in ("ai/.env", ".env", "web/.env.local", "keys/app.pem"):
            self.assertEqual(run(file_event("Read", rel)), 2, rel)
            self.assertEqual(run(file_event("Write", rel)), 2, rel)

    def test_allows_env_example(self) -> None:
        self.assertEqual(run(file_event("Read", ".env.example")), 0)
        self.assertEqual(run(bash("cat api/.env.example")), 0)

    def test_blocks_printing_secrets_in_shell(self) -> None:
        for command in ("cat api/.env", "grep KEY .env.local", "head -3 key.pem"):
            self.assertEqual(run(bash(command)), 2, command)

    def test_allows_sourcing_env_to_run_the_app(self) -> None:
        self.assertEqual(run(bash("set -a && source ../.env && ./mvnw spring-boot:run")), 0)

    def test_blocks_editing_applied_migration(self) -> None:
        rel = "api/src/main/resources/db/migration/V1__core_schema.sql"
        self.assertEqual(run(file_event("Edit", rel)), 2)
        self.assertEqual(run(file_event("Read", rel)), 0)

    def test_allows_new_migration(self) -> None:
        rel = "api/src/main/resources/db/migration/V999__new.sql"
        self.assertEqual(run(file_event("Write", rel)), 0)

    def test_blocks_holdout_edits(self) -> None:
        self.assertEqual(run(file_event("Write", "evals/briefs/holdout.jsonl")), 2)
        self.assertEqual(run(file_event("Write", "evals/briefs/dev.jsonl")), 0)

    def test_ignores_bad_input(self) -> None:
        result = subprocess.run(
            [sys.executable, str(HOOKS / "guard.py")], input="not json", text=True, check=False
        )
        self.assertEqual(result.returncode, 0)


if __name__ == "__main__":
    unittest.main(verbosity=1)
