import json

import httpx

from firstmerge_ai.ops import coldstart
from firstmerge_ai.ops.coldstart import measure, summary


def api(status=200, fail=False):
    def handle(request: httpx.Request) -> httpx.Response:
        if fail:
            raise httpx.ConnectTimeout("slow", request=request)
        return httpx.Response(status, json={"status": "UP"})

    return httpx.Client(transport=httpx.MockTransport(handle))


def test_measure_times_the_wake_up_and_then_the_database():
    ticks = iter([0.0, 61.5, 61.5, 64.0])
    result = measure(api(), "https://api.example/", clock=lambda: next(ticks))
    assert result == {"livez_s": 61.5, "livez": "200", "readiness_s": 2.5, "readiness": "200"}


def test_a_timeout_is_recorded_not_raised():
    result = measure(api(fail=True), "https://api.example", clock=lambda: 0.0)
    assert result["livez"] == "ConnectTimeout"
    assert result["readiness"] == "ConnectTimeout"


def test_summary_uses_only_runs_that_answered():
    lines = [
        {"livez_s": 50, "livez": "200", "readiness_s": 4, "readiness": "200"},
        {"livez_s": 70, "livez": "200", "readiness_s": 6, "readiness": "200"},
        {"livez_s": 180, "livez": "ReadTimeout", "readiness_s": 0, "readiness": "503"},
    ]
    text = summary(lines)
    assert "2 of 3 runs answered" in text
    assert "| Server wake-up (`/livez`) | 60 s | 70 s |" in text
    assert "| Until ready (database too) | 65 s | 76 s |" in text
    assert summary([]) == "No successful cold-start runs yet.\n"


def test_main_appends_one_line_and_fails_when_the_api_does_not_answer(tmp_path, monkeypatch):
    out = tmp_path / "coldstart.jsonl"
    fake = api(status=503)
    monkeypatch.setattr(coldstart.httpx, "Client", lambda **_: fake)
    code = coldstart.main(
        ["--api", "https://api.example", "--idle-minutes", "30", "--out", str(out)]
    )
    assert code == 1
    line = json.loads(out.read_text())
    assert line["idle_minutes"] == 30 and line["livez"] == "503"
