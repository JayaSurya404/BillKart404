import asyncio
from datetime import datetime
from uuid import uuid4

import asyncpg
import pytest
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import HTTPException
from main import Settings
from shops import Invite, Join, Shop, invite, join, save, shops


def profile():
    return Shop(
        id=uuid4(),
        revision=0,
        name="கடை",
        address="Chennai",
        phone="9000000000",
        pin="600001",
        category="Tiffin",
        mode="Quick serve",
        language="Both",
        days={6},
        opens="18:00",
        closes="02:00",
        reset="04:00",
        tax="Unregistered",
        gstin="",
        paused=False,
    )


def test_midnight():
    shop = profile()
    assert shop.is_open(datetime.fromisoformat("2026-12-14T01:59:00+05:30"))
    assert not shop.is_open(datetime.fromisoformat("2026-12-14T02:00:00+05:30"))
    shop.paused = True
    assert not shop.is_open(datetime.fromisoformat("2026-12-13T21:00:00+05:30"))


async def exercise():
    settings = Settings()  # pyright: ignore[reportCallIssue] - environment
    db = await asyncpg.connect(
        host="127.0.0.1",
        port=settings.postgres_port,
        user="bk_identity",
        database="billkart",
        password=settings.identity_password.get_secret_value(),
    )
    tx = db.transaction()
    await tx.start()
    try:

        async def switch():
            await db.execute(
                "SELECT set_config('billkart.user_id',$1,true)", str(uuid4())
            )

        cipher = AESGCM(bytes.fromhex(settings.shop_key.get_secret_value()))
        owner = (db, "owner@example.com", cipher)
        staff = (db, "staff@example.com", cipher)
        await switch()
        shop = profile()
        await save(shop, owner)
        assert (await shops(owner))[0]["profile"].address == shop.address
        assert shop.phone.encode() not in await db.fetchval(
            "SELECT sealed FROM identity.settings WHERE shop_id=$1", shop.id
        )
        shop.revision = 1
        await save(shop, owner)
        with pytest.raises(HTTPException):
            await save(shop, owner)
        grant = Invite(id=shop.id, role="cashier", email=staff[1])
        token = Join(**await invite(grant, owner))
        await switch()
        assert await shops(staff) == []
        with pytest.raises(HTTPException):
            await join(token, owner)
        await join(token, staff)
        assert (await shops(staff))[0] == {
            "id": shop.id,
            "name": shop.name,
            "role": "cashier",
        }
        assert not await db.fetch("SELECT * FROM identity.settings")
        shop.revision = 2
        with pytest.raises(HTTPException):
            await save(shop, staff)
        with pytest.raises(HTTPException):
            await invite(Invite(id=shop.id, role="manager", email=owner[1]), staff)
        await switch()
        with pytest.raises(HTTPException):
            await join(token, staff)
    finally:
        await tx.rollback()
        await db.close()


def test_owner_and_invitation():
    asyncio.run(exercise())
