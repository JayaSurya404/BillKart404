import asyncio
from datetime import datetime
from uuid import uuid4

import asyncpg
import pytest
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import HTTPException
from kitchen import board
from main import Settings
from shops import (
    Invite,
    Join,
    RemoveAccess,
    Shop,
    StaffQuery,
    invite,
    join,
    save,
    shops,
    staff_access,
)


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
        entry = (await shops(staff))[0]
        assert len(entry.pop("staffRef")) == 8
        assert entry == {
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


def test_staff_revocation():
    asyncio.run(revoke_access())


async def revoke_access():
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
        cipher = AESGCM(bytes.fromhex(settings.shop_key.get_secret_value()))
        owner = (db, "owner@example.com", cipher)
        employee = (db, "worker@example.com", cipher)
        boss, worker, other = uuid4(), uuid4(), uuid4()
        a, b = profile(), profile()
        query = StaffQuery(id=a.id, action="list")

        async def switch(uid):
            await db.execute("SELECT set_config('billkart.user_id',$1,true)", str(uid))

        async def issue(shop):
            return Join(
                **await invite(
                    Invite(id=shop.id, email=employee[1], role="cashier"), owner
                )
            )

        await switch(boss)
        await save(a, owner)
        owner_id = await db.fetchval(
            "SELECT access_id FROM identity.memberships WHERE shop_id=$1", a.id
        )
        assert await staff_access(query, owner) == []
        with pytest.raises(HTTPException):
            await staff_access(
                RemoveAccess(id=a.id, access=owner_id, action="revoke"), owner
            )
        cancelled = await issue(a)
        pending = (await staff_access(query, owner))[0]
        assert pending["pending"] and cancelled.code not in str(pending)
        assert employee[1] not in str(pending)
        cancel = RemoveAccess(id=a.id, access=pending["id"], action="cancel")
        assert await staff_access(cancel, owner) == []
        token, duplicate = await issue(a), await issue(a)
        await switch(other)
        await save(b, owner)
        second = await issue(b)
        await switch(worker)
        with pytest.raises(HTTPException):
            await join(cancelled, employee)
        await join(token, employee)
        await join(second, employee)
        assert (await board(db, a.id))["role"] == "cashier"
        assert len(await shops(employee)) == 2
        with pytest.raises(HTTPException):
            await staff_access(query, employee)
        await switch(boss)
        rows = await staff_access(query, owner)
        access = next(row["id"] for row in rows if not row["pending"])
        remove = RemoveAccess(id=a.id, access=access, action="revoke")
        await switch(other)
        with pytest.raises(HTTPException):
            await staff_access(remove, owner)
        with pytest.raises(HTTPException):
            await staff_access(
                RemoveAccess(id=b.id, access=access, action="revoke"), owner
            )
        await switch(worker)
        with pytest.raises(HTTPException):
            await staff_access(remove, employee)
        await switch(boss)
        assert all(r["pending"] for r in await staff_access(remove, owner))
        await switch(worker)
        assert [s["id"] for s in await shops(employee)] == [b.id]
        assert (await board(db, b.id))["role"] == "cashier"
        with pytest.raises(HTTPException):
            await board(db, a.id)
        with pytest.raises(HTTPException):
            await join(duplicate, employee)
        await switch(boss)
        fresh = await issue(a)
        await switch(worker)
        await join(fresh, employee)
        await switch(boss)
        with pytest.raises(HTTPException):
            await staff_access(remove, owner)
        assert any(
            not r["pending"] and r["id"] != access
            for r in await staff_access(query, owner)
        )
    finally:
        await tx.rollback()
        await db.close()
