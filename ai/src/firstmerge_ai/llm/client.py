"""Provider chain over OpenAI-compatible chat endpoints.

All four providers (Groq, Gemini, GitHub Models, Ollama) speak the OpenAI chat-completions
format, so one small adapter covers them and no provider SDK is needed. Model names and
daily budgets come from the environment, because free tiers change without notice
(DECISIONS D12, D17).

Keys are read from the environment at call time and are never logged, printed or put in
an exception message.
"""

from __future__ import annotations

import json
import os
import threading
import time
from collections import Counter
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

import httpx

TRANSIENT = {408, 409, 425, 500, 502, 503, 504}
MOVE_ON = {401, 403, 404, 413, 429}  # quota, auth or model problems: try the next provider


def load_local_env(path: Path | None = None) -> None:
    """Loads KEY=VALUE lines from ai/.env into the environment, without overriding.

    The file is git-ignored and filled in by the user. Values are never printed.
    """
    path = path or Path(__file__).resolve().parents[3] / ".env"
    try:
        lines = path.read_text().splitlines()
    except OSError:
        return
    for line in lines:
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        value = value.strip().strip('"').strip("'")
        if key.strip() and value:
            os.environ.setdefault(key.strip(), value)


class LlmError(Exception):
    """Every provider in the chain failed or was over budget."""


@dataclass(frozen=True)
class Provider:
    name: str
    base_url: str
    model: str
    key_env: str | None  # None for a local model that needs no key
    daily_calls: int
    timeout: float = 60.0
    extra: tuple[tuple[str, str], ...] = ()  # provider-specific request fields

    def key(self) -> str | None:
        return os.environ.get(self.key_env) if self.key_env else None

    def available(self) -> bool:
        return self.key_env is None or bool(self.key())


@dataclass(frozen=True)
class LlmResult:
    text: str
    provider: str
    model: str
    input_tokens: int
    output_tokens: int


def default_chain() -> list[Provider]:
    """Groq, then Gemini, then GitHub Models, then a local Ollama model.

    A provider is used only when its key is set. Ollama is used when FIRSTMERGE_OLLAMA=1,
    so a laptop without it does not wait on a dead port.
    """
    env = os.environ.get
    chain = [
        Provider(
            "groq",
            "https://api.groq.com/openai/v1",
            env("FIRSTMERGE_GROQ_MODEL", "openai/gpt-oss-120b"),
            "GROQ_API_KEY",
            int(env("FIRSTMERGE_GROQ_DAILY", "95")),
            extra=(("reasoning_effort", env("FIRSTMERGE_GROQ_REASONING", "low")),),
        ),
        Provider(
            "gemini",
            "https://generativelanguage.googleapis.com/v1beta/openai",
            env("FIRSTMERGE_GEMINI_MODEL", "gemini-flash-lite-latest"),
            "GEMINI_API_KEY",
            int(env("FIRSTMERGE_GEMINI_DAILY", "200")),
            extra=(("reasoning_effort", env("FIRSTMERGE_GEMINI_REASONING", "low")),),
        ),
        Provider(
            "github-models",
            "https://models.github.ai/inference",
            env("FIRSTMERGE_GITHUB_MODEL", "openai/gpt-4.1-mini"),
            "GITHUB_MODELS_TOKEN",
            int(env("FIRSTMERGE_GITHUB_MODELS_DAILY", "100")),
        ),
    ]
    if env("FIRSTMERGE_OLLAMA") == "1":
        chain.append(
            Provider(
                "ollama",
                env("FIRSTMERGE_OLLAMA_URL", "http://localhost:11434/v1"),
                env("FIRSTMERGE_OLLAMA_MODEL", "qwen2.5-coder:7b"),
                None,
                int(env("FIRSTMERGE_OLLAMA_DAILY", "100000")),
                timeout=300.0,
            )
        )
    return [p for p in chain if p.available()]


class Budget:
    """Calls per provider per UTC day, kept in a small JSON file so separate runs share it."""

    def __init__(self, path: Path | None = None):
        cache = Path(os.environ.get("FIRSTMERGE_CACHE", Path.home() / ".cache" / "firstmerge"))
        self.path = path or cache / "llm-budget.json"
        self._lock = threading.Lock()

    def _load(self) -> dict:
        try:
            data = json.loads(self.path.read_text())
        except (OSError, ValueError):
            return {}
        today = datetime.now(UTC).date().isoformat()
        return data if data.get("day") == today else {}

    def used(self, provider: str) -> int:
        with self._lock:
            return int(self._load().get(provider, 0))

    def spend(self, provider: str) -> None:
        with self._lock:
            data = self._load() or {"day": datetime.now(UTC).date().isoformat()}
            data[provider] = int(data.get(provider, 0)) + 1
            self.path.parent.mkdir(parents=True, exist_ok=True)
            self.path.write_text(json.dumps(data))


# Calls in a row that end in a 429 before a provider is skipped for the rest of the run.
MAX_LIMITED = 2


class LlmClient:
    def __init__(
        self,
        chain: list[Provider] | None = None,
        budget: Budget | None = None,
        transport: httpx.BaseTransport | None = None,
        retry_wait: float = 8.0,
        rate_wait: float = 60.0,
    ):
        self.chain = default_chain() if chain is None else chain
        self.budget = budget or Budget()
        self.transport = transport
        self.retry_wait = retry_wait
        self.rate_wait = rate_wait
        # Calls in a row that still got a 429 after waiting. A per-minute limit clears after
        # one wait; when it does not, it is a daily cap, and this client skips the provider.
        self.limited: Counter[str] = Counter()

    def complete(
        self, system: str, user: str, max_tokens: int = 4000, temperature: float = 0.1
    ) -> LlmResult:
        """Returns the first JSON reply any provider gives. Raises LlmError if none can."""
        if not self.chain:
            raise LlmError("No LLM provider is configured. Set GROQ_API_KEY or GEMINI_API_KEY.")
        problems: list[str] = []
        for provider in self.chain:
            if self.budget.used(provider.name) >= provider.daily_calls:
                problems.append(f"{provider.name}: daily budget used")
                continue
            if self.limited[provider.name] >= MAX_LIMITED:
                problems.append(f"{provider.name}: rate limited, skipped")
                continue
            try:
                return self._call(provider, system, user, max_tokens, temperature)
            except _MoveOn as reason:
                problems.append(f"{provider.name}: {reason}")
        raise LlmError("; ".join(problems))

    def _call(
        self, provider: Provider, system: str, user: str, max_tokens: int, temperature: float
    ) -> LlmResult:
        headers = {"Content-Type": "application/json"}
        key = provider.key()
        if key:
            headers["Authorization"] = f"Bearer {key}"
        body = {
            "model": provider.model,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": user},
            ],
            "max_tokens": max_tokens,
            "temperature": temperature,
            "response_format": {"type": "json_object"},
            **dict(provider.extra),
        }
        url = provider.base_url.rstrip("/") + "/chat/completions"
        with httpx.Client(timeout=provider.timeout, transport=self.transport) as http:
            for attempt in range(2):
                try:
                    response = http.post(url, headers=headers, json=body)
                except httpx.TransportError as error:
                    if attempt == 0:
                        time.sleep(self.retry_wait)
                        continue
                    raise _MoveOn(type(error).__name__) from None
                if response.status_code != 429:  # a refused request does not use the quota
                    self.budget.spend(provider.name)
                if response.status_code in TRANSIENT and attempt == 0:
                    time.sleep(self.retry_wait)
                    continue
                wait = _short_retry_after(response, self.rate_wait)
                if response.status_code == 429 and attempt == 0 and wait is not None:
                    # A per-minute limit: worth one wait. The extra second covers rounding.
                    time.sleep(wait + (1 if wait else 0))
                    continue
                if response.status_code == 429:
                    self.limited[provider.name] += 1
                if response.status_code in MOVE_ON or response.status_code >= 400:
                    raise _MoveOn(f"HTTP {response.status_code}")
                self.limited[provider.name] = 0
                return _parse(provider, response)
        raise _MoveOn("no answer")


def _short_retry_after(
    response: httpx.Response, default: float, limit: float = 65.0
) -> float | None:
    """Seconds to wait on a 429 that looks like a per-minute limit, or None for a daily cap.

    No Retry-After header: assume a per-minute window and wait `default` seconds once.
    """
    value = response.headers.get("retry-after")
    if value is None:
        return default
    try:
        seconds = float(value)
    except ValueError:
        return None
    return seconds if 0 <= seconds <= limit else None


def _parse(provider: Provider, response: httpx.Response) -> LlmResult:
    try:
        data = response.json()
        choice = data["choices"][0]
        text = choice["message"]["content"] or ""
    except (ValueError, KeyError, IndexError, TypeError):
        raise _MoveOn("unreadable reply") from None
    if choice.get("finish_reason") == "length":
        raise _MoveOn("reply cut off at the token limit")
    if not text.strip():
        raise _MoveOn("empty reply")
    usage = data.get("usage") or {}
    return LlmResult(
        text=text,
        provider=provider.name,
        model=provider.model,
        input_tokens=int(usage.get("prompt_tokens") or 0),
        output_tokens=int(usage.get("completion_tokens") or 0),
    )


class _MoveOn(Exception):
    """This provider cannot answer now; the chain should try the next one."""
