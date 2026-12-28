from time import monotonic

from admission import Admission, Budget
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient


def test_refill_and_concurrent_ceiling():
    b = Budget(2, 1, 1)
    now = monotonic()
    assert b.take(now)
    assert not b.take(now)
    b.active -= 1
    assert b.take(now)
    b.active -= 1
    assert not b.take(now + 0.99)
    assert b.take(now + 1)


def test_request_limits_and_independent_lanes():
    application = FastAPI()

    @application.post("/v1/public/test")
    async def size(request: Request):
        return len(await request.body())

    admission = Admission(application)
    admission.public = Budget(3, 0, 1)
    with TestClient(admission) as client:
        assert client.post("/v1/public/test", content=b"a" * 65537).status_code == 413
        assert (
            client.post(
                "/v1/public/test", content=iter([b"a" * 65536, b"b"])
            ).status_code
            == 413
        )
        assert client.post("/v1/public/test", content=b"ok").json() == 2
        limited = client.get("/v1/public/test")
        assert limited.status_code == 429 and limited.headers["retry-after"] == "2"
        assert client.get("/health/live").status_code == 404
        assert client.get("/v1/shops").status_code == 404
        assert admission.public.active == 0


def test_rollback_probe_burst_does_not_depend_on_elapsed_time(monkeypatch):
    monkeypatch.setattr("admission.monotonic", lambda: 1.0)
    app = FastAPI()

    @app.get("/health/live")
    @app.get("/health/ready")
    async def probe():
        return {"ok": True}

    with TestClient(Admission(app)) as client:
        assert client.get("/health/ready").status_code == 200
        for _ in range(6):
            assert client.get("/health/live").status_code == 200
            assert client.get("/health/ready").status_code == 200
        assert client.get("/health/ready").status_code == 200
        assert client.get("/health/ready").status_code == 429
        assert client.get("/health/live").status_code == 200
