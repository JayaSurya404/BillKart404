import asyncio
import json
from datetime import datetime
from uuid import uuid4

import asyncpg
import pytest
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import FastAPI, HTTPException, Request
from main import Settings
from menu import Category, Modifier, ServiceWindow, menu, save_menu
from photos import change_photo, owner_photo, save_photo, thumbnail
from public_menu import (
    Cart,
    CounterChange,
    Line,
    Sharing,
    limit,
    manage_counter,
    quote,
    read_menu,
    share,
)
from pydantic import ValidationError
from redis.asyncio import Redis
from shops import save
from test_menu import dish
from test_photos import sample
from test_shops import profile


@pytest.mark.parametrize(
    "change",
    [
        {"days": []},
        {"days": [True]},
        {"days": [0, 0]},
        {"days": [7]},
        {"opens": "24:00"},
        {"closes": "10:60"},
        {"opens": "11:00"},
    ],
)
def test_invalid_schedule(change):
    with pytest.raises(ValidationError):
        ServiceWindow.model_validate(
            {"days": [0], "opens": "07:00", "closes": "11:00", **change}
        )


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
        slots = json.dumps(
            [
                {"days": [6], "opens": "22:00", "closes": "02:00"},
                {"days": [0], "opens": "07:00", "closes": "11:00"},
            ]
        )
        for instant, expected_open in [
            ("2026-12-13T21:59", False),
            ("2026-12-13T22:00", True),
            ("2026-12-14T01:59", True),
            ("2026-12-14T02:00", False),
            ("2026-12-14T07:00", True),
            ("2026-12-14T11:00", False),
            ("2026-12-15T07:00", False),
        ]:
            assert (
                await db.fetchval(
                    "SELECT identity.in_service($1,$2)",
                    slots,
                    datetime.fromisoformat(instant),
                )
                is expected_open
            )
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
            "counter": None,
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
                    "image_id": None,
                }
            ],
        }
        assert await read_menu(db, cache, code) == expected
        minute = await db.fetchval(
            "SELECT floor(extract(epoch FROM statement_timestamp())/60)::bigint"
        )
        ttls = [
            await cache.ttl(f"public:v6:rows:{code}:1:{m}")
            for m in (minute, minute - 1)
        ]
        assert 0 < max(ttls) <= 120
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
            "subtotal": 7650,
            "fee": 0,
            "saving": 0,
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
        data = thumbnail(sample(), "image/png")

        async def public_photo(link, photo):
            return await db.fetchval("SELECT identity.menu_photo($1,$2)", link, photo)

        app = FastAPI()
        app.state.cache = cache

        async def upload(raw, revision):
            async def receive():
                return {"type": "http.request", "body": raw, "more_body": False}

            req = Request(
                {
                    "type": "http",
                    "app": app,
                    "headers": [(b"content-type", b"image/png")],
                },
                receive,
            )
            return await change_photo(a.id, item.id, revision, req, ctx=ctx)

        first = (await upload(sample(), 4))["image_id"]
        with pytest.raises(HTTPException) as invalid:
            await upload(b"invalid", 5)
        assert invalid.value.status_code == 422
        assert (await read_menu(db, cache, code))["items"][0]["image_id"] == str(first)
        assert await public_photo(code, first) == data
        assert (await owner_photo(a.id, first, ctx)).body == data
        assert await public_photo(other, first) is None
        with pytest.raises(HTTPException) as stale:
            await save_photo(db, a.id, item.id, 4, None)
        assert stale.value.status_code == 409
        second = (await save_photo(db, a.id, item.id, 5, data))["image_id"]
        assert second != first and await public_photo(code, first) is None
        await save_photo(db, a.id, item.id, 6, None)
        assert await public_photo(code, second) is None
        assert (await read_menu(db, cache, code))["items"][0]["image_id"] is None
        last = (await save_photo(db, a.id, item.id, 7, data))["image_id"]
        cat.active = False
        cat.revision = 1
        await save_menu(a.id, cat, ctx)
        assert not (await read_menu(db, cache, code))["items"]
        assert await public_photo(code, last) is None
        cat.revision = 2
        cat.active = True
        await save_menu(a.id, cat, ctx)
        assert await public_photo(code, last) == data
        today = await db.fetchval(
            "SELECT extract(isodow FROM statement_timestamp() AT TIME ZONE 'Asia/Kolkata')::int-1"
        )
        cat.revision = 3
        cat.schedule = [
            ServiceWindow(days=[(today + 2) % 7], opens="07:00", closes="11:00")
        ]
        await save_menu(a.id, cat, ctx)
        assert (await menu(a.id, ctx))["categories"][0]["schedule"] == [
            cat.schedule[0].model_dump()
        ]
        assert not (await read_menu(db, cache, code))["items"]
        assert await public_photo(code, last) is None
        old_client = Category(
            kind="category", id=cat.id, name=cat.name, revision=4, active=True
        )
        with pytest.raises(HTTPException) as stale_edit:
            await save_menu(a.id, old_client, ctx)
        assert stale_edit.value.status_code == 409
        cat.revision = 4
        cat.schedule = []
        await save_menu(a.id, cat, ctx)
        assert await public_photo(code, last) == data
        a.revision = 3
        a.name = "Changed"
        a.language = "Tamil"
        await save(a, ctx)
        assert (await read_menu(db, cache, code))["language"] == "Tamil"

        async def create(label):
            await manage_counter(
                a.id, CounterChange(action="create", menu_code=code, label=label), ctx
            )
            return await db.fetchval(
                "SELECT code FROM identity.counter_links WHERE shop_id=$1 AND label=$2",
                a.id,
                label,
            )

        parcel = await create("Parcel")
        dine = await create("Dining")
        assert len((await menu(a.id, ctx))["counters"]) == 2
        assert (await read_menu(db, cache, parcel))["counter"] == "Parcel"
        assert await public_photo(parcel, last) == data
        assert await db.fetchval(
            "SELECT identity.menu_scope($1)=identity.menu_scope($2)", code, parcel
        )
        with pytest.raises(HTTPException):
            await manage_counter(
                b.id, CounterChange(action="revoke", menu_code=other, code=parcel), ctx
            )
        with pytest.raises(HTTPException):
            await manage_counter(
                a.id,
                CounterChange(
                    action="replace", menu_code=code, code=parcel, label="DINING"
                ),
                ctx,
            )
        assert await public_photo(parcel, last) == data
        await manage_counter(
            a.id,
            CounterChange(action="replace", menu_code=code, code=parcel, label="பார்சல்"),
            ctx,
        )
        assert await public_photo(parcel, last) is None
        with pytest.raises(HTTPException):
            await read_menu(db, cache, parcel)
        with pytest.raises(HTTPException):
            await quote(db, parcel, cart, evening)
        assert (await read_menu(db, cache, dine))["counter"] == "Dining"
        await db.execute("SELECT set_config('billkart.user_id',$1,true)", str(uuid4()))
        with pytest.raises(HTTPException) as foreign:
            await save_photo(db, a.id, item.id, 8, None)
        assert foreign.value.status_code == 403
        assert not await db.fetchval(
            "SELECT thumbnail FROM identity.products WHERE image_id=$1", last
        )
        with pytest.raises(HTTPException) as denied:
            await share(a.id, Sharing(enabled=False), ctx)
        assert denied.value.status_code == 403
        assert not await db.fetch("SELECT * FROM identity.public_menus")
        assert not await db.fetch("SELECT * FROM identity.counter_links")
        with pytest.raises(HTTPException) as denied_link:
            await manage_counter(
                a.id, CounterChange(action="revoke", menu_code=code, code=dine), ctx
            )
        assert denied_link.value.status_code == 403
        await db.execute("SELECT set_config('billkart.user_id',$1,true)", str(actor))
        await share(a.id, Sharing(enabled=False), ctx)
        assert await public_photo(code, last) is None
        with pytest.raises(HTTPException) as revoked:
            await read_menu(db, cache, code)
        assert revoked.value.status_code == 404
        with pytest.raises(HTTPException):
            await quote(db, code, cart, evening)
        assert (await share(a.id, on, ctx))["code"] != code
        assert not (await menu(a.id, ctx))["counters"]
        with pytest.raises(HTTPException):
            await read_menu(db, cache, dine)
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
