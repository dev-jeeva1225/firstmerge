"""Brief eval: build the dataset, then score a retriever against it.

Usage:
    uv run python -m firstmerge_ai.evals build --repos ../data/repos.json --out ../evals/briefs
    uv run python -m firstmerge_ai.evals run --suite briefs --split dev --system bm25

`run` writes `evals/results/<suite>-<system>-<split>-<date>.md`. README numbers may only be
copied from those files. Never tune anything against the holdout split.
"""

from __future__ import annotations

import argparse
import json
import sys
import tarfile
import zlib
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path

import httpx

from firstmerge_ai import github
from firstmerge_ai.evals.bm25 import Bm25
from firstmerge_ai.evals.dataset import (
    EvalCase,
    cases_for_repo,
    names_a_gold_file,
    read_jsonl,
    split_of,
    write_jsonl,
)
from firstmerge_ai.evals.metrics import hit_at, summarise
from firstmerge_ai.evals.source import checkout, read_sources

EVALS = Path(__file__).resolve().parents[4] / "evals"


def build(args: argparse.Namespace) -> None:
    repos = json.loads(args.repos.read_text())
    holdout_path = args.out / "holdout.jsonl"
    if holdout_path.exists() and not args.rewrite_holdout:
        sys.exit(
            f"{holdout_path} exists. Holdout cases are fixed once scored; pass "
            "--rewrite-holdout only if it has never been used for a reported number."
        )
    since = datetime.fromisoformat(args.since).replace(tzinfo=UTC)
    until = datetime.fromisoformat(args.until).replace(tzinfo=UTC) if args.until else None
    cases: list[EvalCase] = []
    with github.client("firstmerge-evals") as http:
        for i, repo in enumerate(repos, 1):
            try:
                found = cases_for_repo(http, repo, since, until, args.per_repo)
            except httpx.HTTPError as error:
                print(f"[{i}/{len(repos)}] {repo['full_name']}: failed ({type(error).__name__})")
                continue
            cases.extend(found)
            print(f"[{i}/{len(repos)}] {repo['full_name']}: {len(found)} case(s)")
    dev = [c for c in cases if split_of(c.repo) == "dev"]
    holdout = [c for c in cases if split_of(c.repo) == "holdout"]
    print(f"dev: {write_jsonl(args.out / 'dev.jsonl', dev)} cases")
    print(f"holdout: {write_jsonl(holdout_path, holdout)} cases")
    manifest = {
        "built_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "repos": str(args.repos),
        "since": args.since,
        "until": args.until,
        "per_repo": args.per_repo,
        "dev": len(dev),
        "holdout": len(holdout),
    }
    (args.out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")


def run(args: argparse.Namespace) -> None:
    if args.system != "bm25":
        sys.exit("Only the bm25 baseline exists so far; the brief pipeline arrives in Phase 3b.")
    cases = read_jsonl(EVALS / args.suite / f"{args.split}.jsonl")
    if args.limit:
        cases = cases[: args.limit]

    def one(case: EvalCase) -> dict:
        try:
            with github.client("firstmerge-evals", timeout=300) as http:
                files = read_sources(checkout(http, case.repo, case.base_sha))
        # One bad archive must not sink the run: record it and keep going.
        except (httpx.HTTPError, tarfile.TarError, zlib.error, EOFError, OSError) as error:
            return {"case": case, "error": type(error).__name__}
        ranked = Bm25(files).rank(f"{case.title}\n{case.body}", k=10)
        reachable = any(g in files for g in case.gold_files)
        return {"case": case, "ranked": ranked, "reachable": reachable, "files": len(files)}

    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        rows = list(pool.map(one, cases))
    for row in rows:
        hit = "error" not in row and hit_at(row["ranked"], row["case"].gold_files, 3)
        status = row.get("error") or ("hit" if hit else "miss")
        print(f"{row['case'].id}: {status}")
    write_report(args, rows)


def write_report(args: argparse.Namespace, rows: list[dict]) -> None:
    scored = [r for r in rows if "error" not in r]
    failed = [r for r in rows if "error" in r]
    metrics = summarise([(r["ranked"], r["case"].gold_files) for r in scored])
    unreachable = sum(not r["reachable"] for r in scored)
    named = [r for r in scored if names_a_gold_file(r["case"])]
    unnamed = [r for r in scored if not names_a_gold_file(r["case"])]
    slices = {
        f"all ({len(scored)})": metrics,
        f"issue names a gold file ({len(named)})": summarise(
            [(r["ranked"], r["case"].gold_files) for r in named]
        ),
        f"issue names no gold file ({len(unnamed)})": summarise(
            [(r["ranked"], r["case"].gold_files) for r in unnamed]
        ),
    }
    today = datetime.now(UTC).date().isoformat()
    lines = [
        f"# Brief eval: {args.system} on {args.suite}/{args.split}",
        "",
        f"- Date: {today}",
        f"- System: `{args.system}` (no LLM, no prompt; this is the baseline to beat)",
        f"- Cases scored: {len(scored)} of {len(rows)} ({len(failed)} failed to download)",
        "- Query: issue title + body.",
        "- Candidates: non-test source files at the fix PR's base commit.",
        f"- Gold file missing from the snapshot (too big or in a skipped folder): {unreachable} "
        "cases. They stay in the denominator.",
        "- Cost: 0 LLM calls, 0 tokens.",
        "",
        'A case "names a gold file" when the issue text contains a gold file\'s name, or its',
        "name without the extension as a whole identifier (generic names such as `index` or",
        "`utils` count only with the extension). Those are the easy cases; the other slice is",
        "where a tour helps most.",
        "",
        "| Slice | " + " | ".join(metrics) + " |",
        "|---|" + "---|" * len(metrics),
        *(
            f"| {name} | " + " | ".join(f"{m.get(k, 0):.3f}" for k in metrics) + " |"
            for name, m in slices.items()
        ),
        "",
        "## Misses at 3",
        "",
        "| Case | Gold | Top 3 |",
        "|---|---|---|",
    ]
    for r in sorted(scored, key=lambda r: r["case"].id):
        case = r["case"]
        if not hit_at(r["ranked"], case.gold_files, 3):
            top = ", ".join(f"`{p}`" for p in r["ranked"][:3]) or "none"
            gold = ", ".join(f"`{p}`" for p in case.gold_files)
            lines.append(f"| [{case.id}]({case.issue_url}) | {gold} | {top} |")
    if failed:
        lines += ["", "## Failed downloads", ""]
        lines += [f"- {r['case'].id}: {r['error']}" for r in failed]
    out = EVALS / "results" / f"{args.suite}-{args.system}-{args.split}-{today}.md"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("\n".join(lines) + "\n")
    print(json.dumps(metrics, indent=2))
    print(f"Wrote {out}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="command", required=True)
    b = sub.add_parser("build", help="build dev and holdout cases from closed beginner issues")
    b.add_argument("--repos", type=Path, default=Path("../data/repos.json"))
    b.add_argument("--out", type=Path, default=EVALS / "briefs")
    b.add_argument("--since", default="2025-01-01", help="oldest issue creation date to use")
    b.add_argument("--until", default=None, help="first issue creation date to leave out")
    b.add_argument("--per-repo", type=int, default=1)
    b.add_argument("--rewrite-holdout", action="store_true", help="replace an unused holdout")
    r = sub.add_parser("run", help="score a retriever and write a results file")
    r.add_argument("--suite", default="briefs")
    r.add_argument("--split", choices=["dev", "holdout"], default="dev")
    r.add_argument("--system", default="bm25")
    r.add_argument("--limit", type=int, default=0)
    r.add_argument("--workers", type=int, default=4)
    args = parser.parse_args()
    {"build": build, "run": run}[args.command](args)


if __name__ == "__main__":
    main()
