"""Retrieval metrics for the brief eval."""

from __future__ import annotations

from collections.abc import Sequence


def hit_at(ranked: Sequence[str], gold: Sequence[str], k: int) -> bool:
    """True when any of the top k files is one the real fix changed."""
    wanted = set(gold)
    return any(path in wanted for path in ranked[:k])


def reciprocal_rank(ranked: Sequence[str], gold: Sequence[str]) -> float:
    wanted = set(gold)
    for i, path in enumerate(ranked, 1):
        if path in wanted:
            return 1 / i
    return 0.0


def summarise(results: Sequence[tuple[Sequence[str], Sequence[str]]]) -> dict[str, float]:
    """Averages over (ranked, gold) pairs: recall@1/3/5/10 and mean reciprocal rank."""
    n = len(results)
    if n == 0:
        return {}
    out = {f"recall@{k}": sum(hit_at(r, g, k) for r, g in results) / n for k in (1, 3, 5, 10)}
    out["mrr"] = sum(reciprocal_rank(r, g) for r, g in results) / n
    return out
