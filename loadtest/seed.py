"""Seed SQL for the load test from the committed real catalogue (web/public/data/catalog.json).

    python3 loadtest/seed.py > seed.sql

60 real repos and their open beginner issues, with health numbers, so the API's queries run
against the same volume as production. Standard library only.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

CATALOG = Path(__file__).resolve().parents[1] / "web" / "public" / "data" / "catalog.json"


def lit(value: object) -> str:
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, (int, float)):
        return str(value)
    if isinstance(value, list):
        return "ARRAY[" + ",".join(lit(v) for v in value) + "]::text[]" if value else "'{}'::text[]"
    return "'" + str(value).replace("'", "''") + "'"


def main() -> None:
    catalog = json.loads(CATALOG.read_text())
    out = ["BEGIN;", "TRUNCATE repo CASCADE;"]
    issue_id = 1
    for repo_id, repo in enumerate(catalog["repos"], 1):
        out.append(
            "INSERT INTO repo (id, full_name, stack, description, stars, closed_to_outsiders, "
            f"last_activity_at, synced_at) VALUES ({repo_id}, {lit(repo['fullName'])}, "
            f"{lit(repo['stack'])}, {lit(repo.get('description'))}, {lit(repo['stars'])}, "
            f"{lit(repo['closedToOutsiders'])}, {lit(repo.get('lastActivityAt'))}, now());"
        )
        out.append(
            "INSERT INTO repo_health (repo_id, median_first_reply_h, newcomer_merge_rate, "
            f"newcomer_pr_count, score, computed_at) VALUES ({repo_id}, "
            f"{lit(repo.get('medianFirstReplyHours'))}, {lit(repo.get('newcomerMergeRate'))}, "
            f"{lit(repo.get('newcomerPrCount') or 0)}, {lit(repo.get('score'))}, now());"
        )
        for issue in repo["issues"]:
            out.append(
                "INSERT INTO issue (id, repo_id, number, title, labels, state, claimed, "
                f"comment_count, created_at, updated_at) VALUES ({issue_id}, {repo_id}, "
                f"{issue['number']}, {lit(issue['title'])}, {lit(issue['labels'])}, 'OPEN', "
                f"{lit(issue['claimed'])}, {issue['commentCount']}, {lit(issue['createdAt'])}, "
                f"{lit(issue['updatedAt'])});"
            )
            issue_id += 1
    out.append("COMMIT;")
    sys.stdout.write("\n".join(out) + "\n")


if __name__ == "__main__":
    main()
