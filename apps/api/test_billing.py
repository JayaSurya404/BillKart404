import asyncio
from datetime import date
from uuid import uuid4

import asyncpg
import pytest
from billing import (
    Adjust,
    Credit,
    Drawer,
    Line,
    Sale,
    Setup,
    Turn,
    View,
    fy,
    priced,
    register,
)
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import HTTPException
from main import Settings
from menu import Category, save_menu
from shops import save
from test_menu import dish
from test_shops import profile


def test_year_tax():
    assert fy(date(2027, 3, 31)) == 2026
    assert fy(date(2027, 4, 1)) == 2027
    row = {
        "id": uuid4(),
        "name": "Coffee",
        "sku": None,
        "weight_grams": 1000,
        "price_paise": 11801,
        "hsn": "0901",
        "rate": 1800,
        "available": True,
        "active": True,
    }
    for n in range(1, 1001):
        x = priced(row, n, "Regular")
        assert (
            x["base"] + x["cgst"] + x["sgst"] == x["total"] == (11801 * n + 500) // 1000
        )
    assert priced(row, 1000, "Composition")["base"] == 11801
    assert priced(row, 1000, "Regular")["base"] == 10001


async def exercise():
    cfg = Settings()  # pyright: ignore[reportCallIssue]
    db = await asyncpg.connect(
        host="127.0.0.1",
        port=cfg.postgres_port,
        user="bk_identity",
        database="billkart",
        password=cfg.identity_password.get_secret_value(),
    )
    tx = db.transaction()
    await tx.start()
    try:
        await db.execute("SELECT set_config('billkart.user_id',$1,true)", str(uuid4()))
        ctx = (
            db,
            "owner@example.com",
            AESGCM(bytes.fromhex(cfg.shop_key.get_secret_value())),
        )
        shop = profile()
        await save(shop, ctx)
        cat = Category(
            kind="category", id=uuid4(), name="Shop", active=True, revision=0
        )
        await save_menu(shop.id, cat, ctx)
        item = dish(cat.id)
        item.weight_grams = 500
        await save_menu(shop.id, item, ctx)

        async def run(action):
            return await register(shop.id, action, ctx)

        await run(
            Setup(
                action="setup",
                id=item.id,
                revision=0,
                sku="ID",
                barcode="00123",
                hsn="",
                rate=None,
            )
        )
        await run(
            Adjust(action="adjust", id=item.id, delta=2, revision=0, reason="delivery")
        )
        sale = Sale(
            action="sale",
            lines=[Line(id=item.id, qty=125)],
            payment="external_upi",
            service=True,
            request=uuid4(),
        )
        with pytest.raises(HTTPException):
            await run(sale.model_copy(update={"lines": [Line(id=item.id, qty=1001)]}))
        quote = await run(sale)
        assert quote["total"] == 638
        sale.confirm = quote["quote"]
        bill = await run(sale)
        assert bill == await run(sale)
        view = View(action="view")
        state = await run(view)
        assert state["closing"] == {"external_upi": 638}
        assert state["items"][0]["units"] == 1 and state["items"][0]["loose"] == 375
        assert bill["token"] == 1
        assert state["drawer"]["expected"] == 0
        for i, (kind, amount, before, after) in enumerate(
            [
                ("float", 10000, 0, 10000),
                ("in", 1000, 10000, 11000),
                ("out", 500, 11000, 10500),
                ("deposit", 5000, 10500, 5500),
                ("count", 5400, 5500, 5500),
            ]
        ):
            move = Drawer.model_validate(
                {
                    "action": "drawer",
                    "day": state["day"],
                    "revision": i,
                    "request": uuid4(),
                    "kind": kind,
                    "amount": amount,
                    "expected": before,
                }
            )
            assert await run(move) == await run(move)
            snapshot = await run(view)
            assert snapshot["drawer"]["expected"] == after
            assert len(snapshot["drawer"]["entries"]) == i + 1
            assert snapshot["closing"] == state["closing"]
            with pytest.raises(HTTPException):
                await run(move.model_copy(update={"request": uuid4()}))
        with pytest.raises(HTTPException):
            await run(
                Drawer(
                    action="drawer",
                    day=state["day"],
                    revision=5,
                    request=uuid4(),
                    kind="out",
                    amount=5501,
                    expected=5500,
                )
            )
        with pytest.raises(asyncpg.InsufficientPrivilegeError):
            async with db.transaction():
                await db.execute(
                    "DELETE FROM identity.drawer_entries WHERE shop_id=$1", shop.id
                )
        for rev, stage in enumerate(["skipped", "waiting", "serving", "done"], 1):
            await run(
                Turn.model_validate(
                    {
                        "action": "turn",
                        "number": bill["number"],
                        "stage": stage,
                        "revision": rev,
                    }
                )
            )
        assert not (await run(view))["turns"]
        item.revision = 1
        item.price_paise = 5000
        await save_menu(shop.id, item, ctx)
        sale.request = uuid4()
        with pytest.raises(HTTPException):
            await run(sale)
        original = View(action="view", number=bill["number"])
        assert await run(original) == bill
        credit = Credit(
            action="credit",
            request=uuid4(),
            original=bill["number"],
            reason="return",
            returned=True,
        )
        note = await run(credit)
        assert note == await run(credit)
        assert (await run(view))["closing"] == {"external_upi": 0}
        credit.request = uuid4()
        with pytest.raises(asyncpg.UniqueViolationError):
            async with db.transaction():
                await run(credit)
        with pytest.raises(asyncpg.InsufficientPrivilegeError):
            async with db.transaction():
                await db.execute("DELETE FROM identity.bills")
        await db.execute("SELECT set_config('billkart.user_id',$1,true)", str(uuid4()))
        assert not await db.fetch(
            "SELECT * FROM identity.bills WHERE shop_id=$1", shop.id
        )
        with pytest.raises(HTTPException):
            await run(original)
    finally:
        await tx.rollback()
        await db.close()


def test_register():
    asyncio.run(exercise())
