from fastapi.testclient import TestClient

from firstmerge_ai.main import app


def test_livez() -> None:
    response = TestClient(app).get("/livez")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}
