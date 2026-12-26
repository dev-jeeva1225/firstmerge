from datetime import UTC, datetime, timedelta

import httpx

from firstmerge_ai.ops.uptime import check_api, check_site, main, report

NOW = datetime(2026, 12, 26, 12, 0, tzinfo=UTC)
CSP = "default-src 'self'; script-src 'self'; frame-ancestors 'none'"


def site(catalog_age=timedelta(hours=3), repos=60, csp=CSP, down=()):
    def handle(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path in down:
            return httpx.Response(503)
        if path == "/":
            return httpx.Response(
                200, text='<div id="root"></div>', headers={"Content-Security-Policy": csp}
            )
        if path == "/privacy":
            return httpx.Response(200, text='<div id="root"></div>')
        if path == "/data/catalog.json":
            generated = (NOW - catalog_age).isoformat().replace("+00:00", "Z")
            return httpx.Response(200, json={"generatedAt": generated, "repos": [{}] * repos})
        if path in ("/livez", "/actuator/health/readiness"):
            return httpx.Response(200, json={"status": "UP"})
        return httpx.Response(404)

    return httpx.Client(transport=httpx.MockTransport(handle))


def failed(checks):
    return [c.name for c in checks if not c.ok]


def test_a_healthy_site_passes_every_check():
    checks = check_site(site(), "https://fm.test/", NOW) + check_api(site(), "https://api.test")
    assert failed(checks) == []
    assert "60 repos, 3 h old" in report(checks, NOW)


def test_a_stale_catalogue_means_the_data_job_is_failing():
    checks = check_site(site(catalog_age=timedelta(hours=13)), "https://fm.test", NOW)
    assert failed(checks) == ["Catalogue data"]
    assert "13 h old" in [c for c in checks if not c.ok][0].detail


def test_an_empty_catalogue_fails():
    assert failed(check_site(site(repos=0), "https://fm.test", NOW)) == ["Catalogue data"]


def test_missing_security_headers_fail():
    assert failed(check_site(site(csp=""), "https://fm.test", NOW)) == ["Security headers"]


def test_a_down_page_or_database_fails_without_crashing():
    assert failed(check_site(site(down=("/",)), "https://fm.test", NOW)) == ["Home page"]
    assert failed(check_api(site(down=("/actuator/health/readiness",)), "https://api.test")) == [
        "API ready (database)"
    ]


def test_a_network_error_is_a_failed_check():
    def broken(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused")

    checks = check_site(httpx.Client(transport=httpx.MockTransport(broken)), "https://fm.test", NOW)
    assert all(not c.ok for c in checks)
    assert "ConnectError" in checks[0].detail


def test_main_returns_1_and_writes_the_report(tmp_path, monkeypatch):
    fake = site(down=("/privacy",))
    monkeypatch.setattr(httpx, "Client", lambda **kwargs: fake)
    out = tmp_path / "report.md"
    assert main(["--site", "https://fm.test", "--out", str(out)]) == 1
    assert "| Privacy page | FAILED | HTTP 503 |" in out.read_text()
