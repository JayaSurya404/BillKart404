import asyncio
from types import SimpleNamespace
from uuid import uuid4

from fastapi.testclient import TestClient
from kitchen import CHANNEL, listen
from main import Settings, app
from redis.asyncio import Redis


def test_redis_resubscription_wakes_existing_rooms():
    async def run():
        cfg = Settings()  # pyright: ignore[reportCallIssue] - environment
        async with Redis(
            host="127.0.0.1",
            port=cfg.redis_port,
            password=cfg.redis_password.get_secret_value(),
        ) as cache:
            room = str(uuid4())
            first, second = asyncio.Event(), asyncio.Event()
            state = SimpleNamespace(
                cache=cache, listeners={room: {first}, str(uuid4()): {second}}
            )
            for _ in range(2):
                # A notification sent before the listener starts is lost to Pub/Sub.
                await cache.publish(CHANNEL, room)
                listener = asyncio.create_task(listen(state))
                try:
                    await asyncio.wait_for(
                        asyncio.gather(first.wait(), second.wait()), 3
                    )
                    first.clear()
                    second.clear()
                    await cache.publish(CHANNEL, room)
                    await asyncio.wait_for(first.wait(), 3)
                    assert not second.is_set()
                    first.clear()
                finally:
                    listener.cancel()
                    await asyncio.gather(listener, return_exceptions=True)

    asyncio.run(run())


def test_kitchen_identity_outage_fails_closed(caplog):
    with TestClient(app) as client:
        # Disable auth configuration only in this test process. No upstream request.
        settings = app.state.settings
        original = settings.supabase_url
        probe = str(uuid4())
        path = f"/v1/shops/kitchen?shop_id={uuid4()}"
        try:
            settings.supabase_url = ""
            response = client.get(path, headers={"Authorization": f"Bearer {probe}"})
            assert response.status_code == 503
            assert response.json() == {"detail": "Identity provider unavailable"}
            assert "Kitchen authentication unavailable (configuration)" in caplog.text
            assert probe not in caplog.text
        finally:
            settings.supabase_url = original
        assert client.get(path).status_code == 401
