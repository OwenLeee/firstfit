from fastapi.testclient import TestClient

from engine.main import app


def test_health_ok():
    assert TestClient(app).get("/health").json() == {"status": "ok"}
