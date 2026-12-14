import pytest
from fastapi.testclient import TestClient
from main import Settings, app
from pydantic import ValidationError


def test_live_and_real_dependencies():
    with TestClient(app) as client:
        assert client.get("/health/live").json() == {"status": "alive"}
        result = client.get("/health/ready")
        assert result.status_code == 200
        assert result.json() == {"postgres": True, "redis": True}
        assert result.headers["cache-control"] == "no-store"


def test_reject_empty_secret(monkeypatch):
    monkeypatch.setenv("REDIS_PASSWORD", "")
    with pytest.raises(ValidationError):
        Settings()  # pyright: ignore[reportCallIssue] - loaded from the environment
