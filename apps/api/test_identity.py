import asyncio
from uuid import uuid4

import asyncpg
from fastapi.testclient import TestClient
from main import Settings, app


def test_no_implicit_access():
    with TestClient(app) as client:
        assert (
            client.post("/v1/shops/operations", json={"action": "list"}).status_code
            == 401
        )
        assert (
            client.post("/v1/shops/operations", json={"action": "suspend"}).status_code
            == 422
        )
        assert (
            client.post("/v1/shops/sponsorships", json={"action": "list"}).status_code
            == 401
        )
        assert (
            client.post(
                "/v1/shops/sponsorships",
                json={"action": "approve", "id": str(uuid4()), "creative": {}},
            ).status_code
            == 422
        )
        assert (
            client.post(
                "/v1/public/sponsor",
                json={
                    "action": "offer",
                    "visitor": str(uuid4()),
                    "code": str(uuid4()),
                    "payment": 100,
                },
            ).status_code
            == 422
        )
        for path in ("/v1/me", "/v1/admin/me"):
            assert client.get(path).status_code == 401


def test_pilot_activation_requires_confirmation_and_sign_in():
    body = {"action": "pilot_activate", "shop": str(uuid4()), "revision": 1}
    with TestClient(app) as client:
        for confirmation in (False, "yes", 1, None):
            body["readiness_confirmed"] = confirmation
            assert client.post("/v1/shops/operations", json=body).status_code == 422
        body["readiness_confirmed"] = True
        assert client.post("/v1/shops/operations", json=body).status_code == 401


def test_invalid_fields_are_not_reflected():
    with TestClient(app) as client:
        result = client.post(
            "/v1/shops/operations",
            json={"action": "list", "phone": "private-test-marker"},
        )
        assert result.status_code == 422
        assert result.json() == {"detail": "Invalid request"}
        assert "no-store" in result.headers["cache-control"]


async def check_policies():
    settings = Settings()  # pyright: ignore[reportCallIssue] - environment
    db = await asyncpg.connect(
        host="127.0.0.1",
        port=settings.postgres_port,
        user="billkart",
        database="billkart",
        password=settings.postgres_password.get_secret_value(),
    )
    tx = db.transaction()
    await tx.start()
    try:
        pairs = [(uuid4(), uuid4()) for _ in range(2)]
        for user, shop in pairs:
            await db.execute(
                "INSERT INTO identity.shops VALUES ($1,'Isolation test')", shop
            )
            await db.execute(
                "INSERT INTO identity.memberships VALUES ($1,$2,'owner')", shop, user
            )
        await db.execute("INSERT INTO identity.administrators VALUES ($1)", pairs[0][0])
        await db.execute("SET LOCAL ROLE bk_identity")
        assert not await db.fetch("SELECT * FROM identity.administrators")
        assert not await db.fetch("SELECT * FROM identity.shops")
        for user, shop in pairs:
            await db.execute("SELECT set_config('billkart.user_id',$1,true)", str(user))
            assert await db.fetchval(
                "SELECT EXISTS (SELECT FROM identity.administrators)"
            ) == (user == pairs[0][0])
            assert [
                r["id"] for r in await db.fetch("SELECT id FROM identity.shops")
            ] == [shop]
            assert [
                r["shop_id"]
                for r in await db.fetch("SELECT shop_id FROM identity.memberships")
            ] == [shop]
            assert not await db.fetchval(
                "SELECT has_table_privilege(current_user,'identity.administrators','INSERT')"
            )
    finally:
        await tx.rollback()
        await db.close()


def test_isolation():
    asyncio.run(check_policies())
