"""The baseline retriever: plain BM25 over file paths and contents.

Any brief pipeline has to beat this to be worth an LLM call. It is deliberately simple and
untuned: identifiers are split on camelCase and snake_case, path tokens count three times
(a newcomer's issue often names the feature, which usually names the file), and contents
are capped so one huge file cannot dominate.
"""

from __future__ import annotations

import math
import re
from collections import Counter

WORD = re.compile(r"[A-Za-z][A-Za-z0-9]*")
CAMEL = re.compile(r"[A-Z]+(?=[A-Z][a-z])|[A-Z]?[a-z]+|[A-Z]+|[0-9]+")
STOP = frozenset(
    "the a an and or of to in on for is it this that with as be by are was at from not "
    "if when should can we i you but have has use used using get set new return true false "
    "none null self def class import public private static void int string var let const "
    "function".split()
)
PATH_WEIGHT = 3
MAX_CONTENT_CHARS = 60_000


def tokens(text: str) -> list[str]:
    out: list[str] = []
    for word in WORD.findall(text):
        parts = CAMEL.findall(word)
        candidates = [word] + parts if len(parts) > 1 else [word]
        out.extend(t.lower() for t in candidates)
    return [t for t in out if len(t) > 1 and t not in STOP]


class Bm25:
    def __init__(self, files: dict[str, str], k1: float = 1.2, b: float = 0.75):
        self.k1, self.b = k1, b
        self.paths = sorted(files)
        self.docs: list[Counter[str]] = []
        for path in self.paths:
            doc = Counter(tokens(path.replace("/", " ").replace(".", " ")) * PATH_WEIGHT)
            doc.update(tokens(files[path][:MAX_CONTENT_CHARS]))
            self.docs.append(doc)
        self.lengths = [sum(d.values()) for d in self.docs]
        self.avg = sum(self.lengths) / len(self.lengths) if self.lengths else 0.0
        df: Counter[str] = Counter()
        for doc in self.docs:
            df.update(doc.keys())
        n = len(self.docs)
        self.idf = {t: math.log(1 + (n - c + 0.5) / (c + 0.5)) for t, c in df.items()}

    def rank(self, query: str, k: int = 10) -> list[str]:
        terms = set(tokens(query))
        scored: list[tuple[float, str]] = []
        for path, doc, length in zip(self.paths, self.docs, self.lengths, strict=True):
            score = 0.0
            for term in terms:
                tf = doc.get(term)
                if tf:
                    norm = self.k1 * (1 - self.b + self.b * length / self.avg)
                    score += self.idf[term] * tf * (self.k1 + 1) / (tf + norm)
            if score > 0:
                scored.append((score, path))
        scored.sort(key=lambda s: (-s[0], s[1]))
        return [path for _, path in scored[:k]]
