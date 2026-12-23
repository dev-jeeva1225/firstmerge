import json
from collections import Counter

import httpx
import pytest

from firstmerge_ai.llm import Budget, LlmClient, LlmError, Provider


def provider(name: str, daily: int = 10) -> Provider:
    return Provider(name, f"https://{name}.test/v1", f"{name}-model", None, daily)


def reply(text: str = '{"ok": true}') -> httpx.Response:
    body = {
        "choices": [{"message": {"content": text}}],
        "usage": {"prompt_tokens": 120, "completion_tokens": 30},
    }
    return httpx.Response(200, json=body)


def client(handler, *providers: Provider, budget: Budget) -> LlmClient:
    return LlmClient(
        list(providers),
        budget=budget,
        transport=httpx.MockTransport(handler),
        retry_wait=0,
        rate_wait=0,
    )


@pytest.fixture
def budget(tmp_path) -> Budget:
    return Budget(tmp_path / "budget.json")


def test_first_provider_answers(budget):
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request.url.host)
        sent = json.loads(request.content)
        assert sent["response_format"] == {"type": "json_object"}
        assert sent["messages"][0]["role"] == "system"
        return reply()

    result = client(handler, provider("a"), provider("b"), budget=budget).complete("sys", "user")
    assert (result.provider, result.input_tokens, result.output_tokens) == ("a", 120, 30)
    assert seen == ["a.test"]
    assert budget.used("a") == 1


def test_falls_back_when_a_provider_is_out_of_quota(budget):
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(429) if request.url.host == "a.test" else reply()

    result = client(handler, provider("a"), provider("b"), budget=budget).complete("s", "u")
    assert result.provider == "b"


def test_waits_once_on_a_short_rate_limit(budget):
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(1)
        return httpx.Response(429, headers={"retry-after": "0"}) if len(calls) == 1 else reply()

    assert client(handler, provider("a"), budget=budget).complete("s", "u").provider == "a"
    assert len(calls) == 2


def test_retries_once_on_a_server_error(budget):
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(1)
        return httpx.Response(503) if len(calls) == 1 else reply()

    assert client(handler, provider("a"), budget=budget).complete("s", "u").provider == "a"


def test_skips_a_provider_whose_daily_budget_is_used(budget):
    budget.spend("a")

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.host == "b.test"
        return reply()

    chain = (provider("a", daily=1), provider("b"))
    assert client(handler, *chain, budget=budget).complete("s", "u").provider == "b"


def test_raises_when_every_provider_fails_without_leaking_keys(budget, monkeypatch):
    monkeypatch.setenv("FAKE_KEY", "secret-value-123")
    keyed = Provider("a", "https://a.test/v1", "m", "FAKE_KEY", 10)

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers["authorization"] == "Bearer secret-value-123"
        return httpx.Response(401, text="bad key secret-value-123")

    with pytest.raises(LlmError) as error:
        client(handler, keyed, budget=budget).complete("s", "u")
    assert "secret-value-123" not in str(error.value)
    assert "HTTP 401" in str(error.value)


def test_a_provider_without_its_key_is_left_out(monkeypatch):
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GITHUB_MODELS_TOKEN", raising=False)
    monkeypatch.delenv("FIRSTMERGE_OLLAMA", raising=False)
    from firstmerge_ai.llm import default_chain

    assert default_chain() == []
    monkeypatch.setenv("GEMINI_API_KEY", "x")
    assert [p.name for p in default_chain()] == ["gemini"]


def test_no_providers_is_a_clear_error(budget):
    with pytest.raises(LlmError, match="No LLM provider"):
        LlmClient([], budget=budget).complete("s", "u")


def test_local_env_fills_missing_keys_only(tmp_path, monkeypatch):
    from firstmerge_ai.llm import load_local_env

    env_file = tmp_path / "local.env"
    env_file.write_text('# comment\nFM_TEST_A="one"\nFM_TEST_B=two\nFM_TEST_EMPTY=\nnot a line\n')
    monkeypatch.delenv("FM_TEST_A", raising=False)
    monkeypatch.setenv("FM_TEST_B", "kept")
    monkeypatch.delenv("FM_TEST_EMPTY", raising=False)
    load_local_env(env_file)
    import os

    assert os.environ["FM_TEST_A"] == "one"
    assert os.environ["FM_TEST_B"] == "kept"
    assert "FM_TEST_EMPTY" not in os.environ


@pytest.mark.parametrize(
    "choice",
    [
        {"message": {"content": '{"cut": '}, "finish_reason": "length"},
        {"message": {"content": None}, "finish_reason": "stop"},
        {"message": {"content": "   "}, "finish_reason": "stop"},
    ],
)
def test_cut_off_or_empty_replies_move_to_the_next_provider(budget, choice):
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "a.test":
            return httpx.Response(200, json={"choices": [choice]})
        return reply()

    assert (
        client(handler, provider("a"), provider("b"), budget=budget).complete("s", "u").provider
        == "b"
    )


def test_provider_specific_fields_are_sent(budget):
    tuned = Provider("a", "https://a.test/v1", "m", None, 10, extra=(("reasoning_effort", "low"),))

    def handler(request: httpx.Request) -> httpx.Response:
        assert json.loads(request.content)["reasoning_effort"] == "low"
        return reply()

    assert client(handler, tuned, budget=budget).complete("s", "u").provider == "a"


def test_a_429_without_retry_after_waits_once_and_is_not_counted(budget):
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(1)
        return httpx.Response(429) if len(calls) == 1 else reply()

    assert client(handler, provider("a"), budget=budget).complete("s", "u").provider == "a"
    assert len(calls) == 2
    assert budget.used("a") == 1  # only the answered call counts


def test_a_long_retry_after_means_a_daily_cap_and_moves_on(budget):
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "a.test":
            return httpx.Response(429, headers={"retry-after": "3600"})
        return reply()

    assert (
        client(handler, provider("a"), provider("b"), budget=budget).complete("s", "u").provider
        == "b"
    )


def test_a_provider_that_stays_rate_limited_is_skipped_after_two_calls(budget):
    hits = Counter()

    def handler(request: httpx.Request) -> httpx.Response:
        hits[request.url.host] += 1
        return httpx.Response(429) if request.url.host == "a.test" else reply()

    llm = client(handler, provider("a"), provider("b"), budget=budget)
    for _ in range(4):
        assert llm.complete("s", "u").provider == "b"
    assert hits["a.test"] == 4  # two calls, each with one wait and retry, then skipped
