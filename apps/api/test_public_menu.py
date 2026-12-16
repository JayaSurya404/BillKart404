import asyncio
from datetime import datetime
from uuid import uuid4

import asyncpg
import pytest
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import HTTPException
from main import Settings
from menu import Category, Modifier, save_menu
from public_menu import Cart, Line, Sharing, limit, quote, read_menu, share
from pydantic import ValidationError
from redis.asyncio import Redis
from shops import save
from test_menu import dish
from test_shops import profile


async def exercise():
    settings = Settings()  # pyright: ignore[reportCallIssue] - environment
    db = await asyncpg.connect(
        host="127.0.0.1",
        port=settings.postgres_port,
        user="bk_identity",
        database="billkart",
        password=settings.identity_password.get_secret_value(),
    )
    cache = Redis(
        host="127.0.0.1",
        port=settings.redis_port,
        password=settings.redis_password.get_secret_value(),
    )
    tx = db.transaction()
    await tx.start()
    try:
        actor = uuid4()
        await db.execute("SELECT set_config('billkart.user_id',$1,true)", str(actor))
        ctx = (
            db,
            "owner@example.com",
            AESGCM(bytes.fromhex(settings.shop_key.get_secret_value())),
        )
        a, b = profile(), profile()
        a.paused = True
        b.name = "Second"
        for shop in [a, b]:
            await save(shop, ctx)
        cat = Category(
            kind="category", id=uuid4(), name="Tiffin", active=True, revision=0
        )
        await save_menu(a.id, cat, ctx)
        item = dish(cat.id)
        await save_menu(a.id, item, ctx)
        on = Sharing(enabled=True)
        code = (await share(a.id, on, ctx))["code"]
        other = (await share(b.id, on, ctx))["code"]
        assert code and other and code != other
        assert (await share(a.id, on, ctx))["code"] == code
        expected = {
            "shop": a.name,
            "language": "Both",
            "status": "paused",
            "items": [
                {
                    "id": str(item.id),
                    "name": "Idli",
                    "category": "Tiffin",
                    "tamil": "இட்லி",
                    "price": 2550,
                    "available": True,
                    "modifiers": [],
                    "weight_grams": None,
                }
            ],
        }
        assert await read_menu(db, cache, code) == expected
        assert 0 < await cache.ttl(f"public:v4:rows:{code}:1") <= 120
        cart = Cart(lines=[Line(id=item.id, quantity=3)])
        evening = datetime.fromisoformat("2026-12-13T21:00:00+05:30")
        assert (await quote(db, code, cart, evening))["status"] == "paused"
        assert (await quote(db, other, cart, evening))["status"] == "unavailable"
        a.paused = False
        a.revision = 1
        await save(a, ctx)
        assert await quote(db, code, cart, evening) == {
            "status": "open",
            "total_paise": 7650,
        }
        assert (await quote(db, code, cart, evening.replace(hour=12)))[
            "status"
        ] == "closed"
        a.paused = True
        a.revision = 2
        await save(a, ctx)
        assert await read_menu(db, cache, code) == expected
        assert not (await read_menu(db, cache, other))["items"]
        extra = Modifier(
            kind="modifier",
            id=uuid4(),
            product_id=item.id,
            name="Ghee",
            tamil="நெய்",
            price_paise=500,
            active=True,
            available=True,
            revision=0,
        )
        await save_menu(a.id, extra, ctx)
        assert (await read_menu(db, cache, code))["items"][0]["modifiers"][0][
            "price"
        ] == 500
        extra.revision = 1
        extra.active = False
        await save_menu(a.id, extra, ctx)
        assert await read_menu(db, cache, code) == expected
        item.revision = 1
        item.available = False
        item.price_paise = 3450
        await save_menu(a.id, item, ctx)
        fresh = await read_menu(db, cache, code)
        assert (await quote(db, code, cart, evening))["status"] == "unavailable"
        assert fresh["items"][0]["price"] == 3450 and not fresh["items"][0]["available"]
        item.active = False
        item.revision = 2
        await save_menu(a.id, item, ctx)
        assert not (await read_menu(db, cache, code))["items"]
        item.active = True
        item.revision = 3
        item.weight_grams = 1005
        await save_menu(a.id, item, ctx)
        pack = (await read_menu(db, cache, code))["items"][0]
        assert pack["weight_grams"] == 1005 and pack["name"] == "Idli · 1.005 kg"
        cat.active = False
        cat.revision = 1
        await save_menu(a.id, cat, ctx)
        assert not (await read_menu(db, cache, code))["items"]
        a.revision = 3
        a.name = "Changed"
        a.language = "Tamil"
        await save(a, ctx)
        assert (await read_menu(db, cache, code))["language"] == "Tamil"
        await db.execute("SELECT set_config('billkart.user_id',$1,true)", str(uuid4()))
        with pytest.raises(HTTPException) as denied:
            await share(a.id, Sharing(enabled=False), ctx)
        assert denied.value.status_code == 403
        assert not await db.fetch("SELECT * FROM identity.public_menus")
        await db.execute("SELECT set_config('billkart.user_id',$1,true)", str(actor))
        await share(a.id, Sharing(enabled=False), ctx)
        with pytest.raises(HTTPException) as revoked:
            await read_menu(db, cache, code)
        assert revoked.value.status_code == 404
        with pytest.raises(HTTPException):
            await quote(db, code, cart, evening)
        assert (await share(a.id, on, ctx))["code"] != code
        key = "test:" + str(uuid4())
        await limit(cache, key, 1)
        with pytest.raises(HTTPException) as blocked:
            await limit(cache, key, 1)
        assert blocked.value.status_code == 429
        assert 0 < await cache.ttl("public:v1:limit:" + key) <= 60
    finally:
        await tx.rollback()
        await db.close()
        await cache.aclose()


def test_public_menu():
    asyncio.run(exercise())


@pytest.mark.parametrize("bad", [0, -1, 100, True, "1", 1.5])
def test_bad_quantity(bad):
    with pytest.raises(ValidationError):
        Cart.model_validate({"lines": [{"id": uuid4(), "quantity": bad}]})


def test_modifier_limits():
    a, b = uuid4(), uuid4()
    line = {"id": uuid4(), "quantity": 1}
    for ids in ([a, a], [uuid4() for _ in range(9)]):
        with pytest.raises(ValidationError):
            Line.model_validate({**line, "modifiers": ids})
    with pytest.raises(ValidationError):
        Cart.model_validate(
            {"lines": [{**line, "modifiers": ids} for ids in ([a, b], [b, a])]}
        )


def test_cart_shape():
    line = {"id": uuid4(), "quantity": 1}
    for lines in (
        [],
        [line, line],
        [{**line, "price": 1}],
        [{"id": uuid4(), "quantity": 1} for _ in range(41)],
    ):
        with pytest.raises(ValidationError):
            Cart.model_validate({"lines": lines})
