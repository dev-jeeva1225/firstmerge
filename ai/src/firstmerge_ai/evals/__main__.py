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
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path

import httpx

from firstmerge_ai import github
from firstmerge_ai.brief.pipeline import make_brief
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
from firstmerge_ai.evals.source import CACHE, checkout, read_sources
from firstmerge_ai.llm import LlmClient, LlmResult, load_local_env
from firstmerge_ai.prompts import PROMPT_VERSION, VERSIONS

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
    if args.system == "brief" and args.split == "holdout" and not args.final:
        sys.exit("Scoring the LLM on holdout is for final numbers only. Pass --final to confirm.")
    if args.system == "brief":
        load_local_env()
    llm = LlmClient() if args.system == "brief" else None
    if llm is not None and not llm.chain:
        sys.exit("No LLM provider is configured. Set GROQ_API_KEY or GEMINI_API_KEY.")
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
        reachable = any(g in files for g in case.gold_files)
        row = {"case": case, "reachable": reachable, "files": len(files)}
        if llm is None:
            row["ranked"] = Bm25(files).rank(f"{case.title}\n{case.body}", k=10)
            return row
        cached = load_reply(case, args.prompt) if args.resume else None
        result = make_brief(llm, case.title, case.body, files, args.prompt, cached)
        if cached is None:
            save_reply(case, result)
        if result.error and not result.error.startswith("invalid"):
            # Provider outages and empty repos say nothing about the model: not scored.
            return {"case": case, "error": result.error}
        row["ranked"] = result.ranked
        row["replayed"] = cached is not None
        row["brief_error"] = result.error
        row["candidate_hit"] = hit_at(result.context.candidates, case.gold_files, 99)
        if result.llm:
            row["llm"] = result.llm
        return row

    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        rows = list(pool.map(one, cases))
    for row in rows:
        hit = "error" not in row and hit_at(row["ranked"], row["case"].gold_files, 3)
        status = row.get("error") or row.get("brief_error") or ("hit" if hit else "miss")
        print(f"{row['case'].id}: {status}")
    write_report(args, rows)


REPLIES = CACHE.parent / "replies"


def reply_path(case: EvalCase, prompt: str) -> Path:
    """One saved reply per case and prompt version, so versions never overwrite each other."""
    return REPLIES / prompt / (case.id.replace("/", "__").replace("#", "-") + ".json")


def save_reply(case: EvalCase, result) -> None:
    """Keeps the raw model reply in the local cache (never committed) to study drops."""
    if result.llm is None:
        return
    path = reply_path(case, result.prompt_version)
    path.parent.mkdir(parents=True, exist_ok=True)
    record = {
        "case": case.id,
        "prompt_version": result.prompt_version,
        "provider": result.llm.provider,
        "model": result.llm.model,
        "error": result.error,
        "input_tokens": result.llm.input_tokens,
        "output_tokens": result.llm.output_tokens,
        "reply": result.llm.text,
    }
    path.write_text(json.dumps(record, indent=2))


def load_reply(case: EvalCase, prompt: str) -> LlmResult | None:
    """An earlier reply for this case and prompt version, if one was saved."""
    path = reply_path(case, prompt)
    try:
        record = json.loads(path.read_text())
    except (OSError, ValueError):
        return None
    if record.get("prompt_version") != prompt:
        return None
    return LlmResult(
        text=record["reply"],
        provider=record["provider"],
        model=record["model"],
        # Replies saved before token counts were recorded have none: -1 marks them.
        input_tokens=int(record.get("input_tokens", -1)),
        output_tokens=int(record.get("output_tokens", -1)),
    )


def tokens(calls: list[LlmResult], field: str) -> int:
    return sum(getattr(c, field) for c in calls)


def system_lines(args: argparse.Namespace, scored: list[dict]) -> list[str]:
    if args.system == "bm25":
        return [
            "- System: `bm25` (no LLM, no prompt; this is the baseline to beat)",
            "- Cost: 0 LLM calls, 0 tokens.",
        ]
    calls = [r["llm"] for r in scored if "llm" in r]
    new = [r["llm"] for r in scored if "llm" in r and not r.get("replayed")]
    known = [c for c in calls if c.input_tokens >= 0]
    dropped = [r for r in scored if r.get("brief_error")]
    reasons = Counter(r["brief_error"].split(":")[0] for r in dropped)
    providers = Counter(f"{c.provider} ({c.model})" for c in calls)
    in_candidates = sum(r.get("candidate_hit", False) for r in scored)
    return [
        f"- System: `brief`, prompt `{args.prompt}`",
        "- Ranking: the brief's files in its order, then the other BM25 candidates. A dropped",
        "  brief shows a newcomer nothing, so it counts as a miss.",
        f"- Models used: {', '.join(f'{k} x{v}' for k, v in providers.items()) or 'none'}",
        f"- Briefs dropped: {len(dropped)} of {len(scored)} "
        f"({', '.join(f'{k} {v}' for k, v in reasons.items()) or 'none'})",
        f"- A gold file was among the candidates shown to the model: {in_candidates} of "
        f"{len(scored)}",
        f"- Cost of the replies scored: {len(calls)} LLM calls, {tokens(known, 'input_tokens')} "
        f"input and {tokens(known, 'output_tokens')} output tokens, on free tiers"
        + (
            f" ({len(calls) - len(known)} replies saved without token counts)."
            if len(known) < len(calls)
            else "."
        ),
        f"- This run: {len(new)} new calls; {len(calls) - len(new)} replies replayed from the "
        "local cache and validated again.",
    ]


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
        *system_lines(args, scored),
        f"- Cases scored: {len(scored)} of {len(rows)} ({len(failed)} could not be scored)",
        "- Query: issue title + body.",
        "- Candidates: non-test source files at the fix PR's base commit.",
        f"- Gold file missing from the snapshot (too big or in a skipped folder): {unreachable} "
        "cases. They stay in the denominator.",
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
        lines += ["", "## Not scored (download or provider failures)", ""]
        lines += [f"- {r['case'].id}: {r['error']}" for r in failed]
    name = args.system if args.system == "bm25" else f"{args.system}-{args.prompt}"
    size = f"-n{len(rows)}" if args.limit else ""
    out = EVALS / "results" / f"{args.suite}-{name}-{args.split}{size}-{today}.md"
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
    r.add_argument("--system", choices=["bm25", "brief"], default="bm25")
    r.add_argument("--final", action="store_true", help="allow the LLM on the holdout split")
    r.add_argument("--prompt", choices=sorted(VERSIONS), default=PROMPT_VERSION)
    r.add_argument(
        "--resume",
        action="store_true",
        help="reuse saved replies for this prompt version; call the model only for the rest",
    )
    r.add_argument("--limit", type=int, default=0)
    r.add_argument("--workers", type=int, default=4)
    args = parser.parse_args()
    {"build": build, "run": run}[args.command](args)


if __name__ == "__main__":
    main()
