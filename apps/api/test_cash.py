import asyncio
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import asyncpg
import pytest
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import HTTPException
from kitchen import Action, board
from main import Settings
from menu import Category, Modifier, ServiceWindow, save_menu
from public_menu import (
    Cart,
    CashLine,
    Counter,
    CounterChange,
    Rules,
    Sharing,
    Submission,
    counter,
    manage_counter,
    quote,
    save_rules,
    share,
    submit_cash,
)
from pydantic import ValidationError
from shops import Invite, Join, invite, join, save
from test_menu import dish
from test_shops import profile


@pytest.mark.parametrize("amount", [True, 0, -1, 1.2, "500"])
def test_invalid_tender(amount):
    with pytest.raises(ValidationError):
        Counter.model_validate({"reference": "0000000000", "tender": amount})


def test_consent_required():
    with pytest.raises(ValidationError):
        Submission(
            attempt=uuid4(),
            pickup="Guest",
            lines=[CashLine(id=uuid4(), price=100, quantity=1)],
        )
    with pytest.raises(ValidationError):
        Rules(revision=0, fee=-1, percent=10, cap=500, minimum=1000, daily=2)


async def cash_flow():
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
        actor = uuid4()

        async def switch(uid):
            await db.execute("SELECT set_config('billkart.user_id',$1,true)", str(uid))

        await switch(actor)
        key = AESGCM(bytes.fromhex(settings.shop_key.get_secret_value()))
        ctx = (db, "owner@example.com", key)
        shop = profile()
        instant = datetime.now(UTC)
        now = instant + timedelta(minutes=330)
        shop.days = set(range(7))
        shop.opens = (now - timedelta(hours=1)).strftime("%H:%M")
        shop.closes = (now + timedelta(hours=1)).strftime("%H:%M")
        await save(shop, ctx)
        cat = Category(
            kind="category", id=uuid4(), name="Breakfast", revision=0, active=True
        )
        await save_menu(shop.id, cat, ctx)
        item = dish(cat.id)
        await save_menu(shop.id, item, ctx)
        code = (await share(shop.id, Sharing(enabled=True), ctx))["code"]
        assert code
        mini = dish(cat.id)
        mini.parent_id = item.id
        mini.name = "Mini"
        mini.tamil = "மினி"
        mini.price_paise = 1275
        mini.weight_grams = 250
        await save_menu(shop.id, mini, ctx)
        line = CashLine(id=item.id, quantity=1, price=2550)
        small = CashLine(id=mini.id, weight_grams=250, quantity=2, price=1275)
        order = Submission(attempt=uuid4(), lines=[line, small])
        cart = Cart(lines=[small])
        assert (await quote(db, code, cart, instant))["total_paise"] == 2550
        extra = Modifier(
            kind="modifier",
            id=uuid4(),
            product_id=mini.id,
            name="Ghee",
            tamil="நெய்",
            price_paise=500,
            active=True,
            available=True,
            revision=0,
        )
        await save_menu(shop.id, extra, ctx)
        custom = CashLine(
            id=mini.id, weight_grams=250, quantity=2, price=1775, modifiers=[extra.id]
        )
        mixed = Cart(lines=[small, custom])
        assert (await quote(db, code, mixed, instant))["total_paise"] == 6100

        async def rejected(lines):
            assert code is not None
            with pytest.raises(HTTPException) as failed:
                await submit_cash(db, code, Submission(attempt=uuid4(), lines=lines))
            assert failed.value.status_code == 409

        for stale in (None, 500):
            changed = CashLine(id=mini.id, quantity=2, price=1275, weight_grams=stale)
            await rejected([changed])
            assert (await quote(db, code, Cart(lines=[changed]), instant))[
                "status"
            ] == "unavailable"
        await rejected([custom, custom])
        wrong = CashLine(id=item.id, quantity=1, price=3050, modifiers=[extra.id])
        await rejected([wrong])
        assert (await quote(db, code, Cart(lines=[wrong]), instant))[
            "status"
        ] == "unavailable"
        rules = Rules(revision=0, fee=300, percent=10, minimum=5000, cap=500, daily=1)
        await save_rules(shop.id, rules, ctx)
        with pytest.raises(HTTPException):
            await save_rules(shop.id, rules, ctx)
        assert (await quote(db, code, cart, instant))["saving"] == 0
        takeaway = Cart(lines=mixed.lines, parcel=True)
        assert await quote(db, code, takeaway, instant) == {
            "status": "open",
            "subtotal": 6100,
            "fee": 300,
            "saving": 500,
            "total_paise": 5900,
        }
        await rejected([small, custom])
        basket = Submission(
            attempt=uuid4(),
            lines=[small, custom],
            parcel=True,
            fee=300,
            saving=500,
            pickup="Test pickup",
            consent="pickup-v1-en",
        )
        signed = await submit_cash(db, code, basket, "browser-a", key)
        assert (
            signed["total"] == 5900 and signed["has_pickup"] and "pickup" not in signed
        )
        lookup_alias = Counter(reference=signed["reference"])
        assert (await counter(shop.id, lookup_alias, ctx))["pickup"] == "Test pickup"
        status = Submission(attempt=basket.attempt)
        with pytest.raises(HTTPException):
            await submit_cash(db, code, status, "browser-b")
        assert await submit_cash(db, code, status, "browser-a") == signed
        assert (await quote(db, code, takeaway, instant))["saving"] == 0
        status.forget = True
        assert not (await submit_cash(db, code, status, "browser-a"))["has_pickup"]
        assert "pickup" not in await counter(shop.id, lookup_alias, ctx)
        rules.revision = 1
        rules.percent = 0
        await save_rules(shop.id, rules, ctx)
        configured = Submission(attempt=uuid4(), lines=[small, custom])
        snapshot = await submit_cash(db, code, configured)
        assert snapshot["total"] == 6100
        assert any(x["tamil"] == "இட்லி · மினி · 250 g + நெய்" for x in snapshot["items"])
        cat.revision = 1
        cat.schedule = [
            ServiceWindow(days=[(now.weekday() + 2) % 7], opens="07:00", closes="11:00")
        ]
        await save_menu(shop.id, cat, ctx)
        assert (await quote(db, code, mixed, instant))["status"] == "unavailable"
        await rejected([small, custom])
        assert await submit_cash(db, code, configured) == snapshot
        cat.revision = 2
        cat.schedule = [
            ServiceWindow(days=list(range(7)), opens=shop.opens, closes=shop.closes)
        ]
        await save_menu(shop.id, cat, ctx)
        assert (await quote(db, code, mixed, instant))["total_paise"] == 6100
        extra.revision = 1
        extra.price_paise = 600
        await save_menu(shop.id, extra, ctx)
        await rejected([custom])
        assert await submit_cash(db, code, configured) == snapshot
        custom.price = 1875
        extra.revision = 2
        extra.available = False
        await save_menu(shop.id, extra, ctx)
        await rejected([custom])
        assert (await quote(db, code, mixed, instant))["status"] == "unavailable"
        small.price = 100
        with pytest.raises(HTTPException):
            await submit_cash(db, code, order)
        small.price = 1275
        main_code = code
        await manage_counter(
            shop.id,
            CounterChange(action="create", menu_code=main_code, label="Parcel"),
            ctx,
        )
        code = await db.fetchval(
            "SELECT code FROM identity.counter_links WHERE shop_id=$1", shop.id
        )
        assert (await quote(db, code, cart, instant))["total_paise"] == 2550
        created = await submit_cash(db, code, order)
        assert created["counter"] == "Parcel"
        await manage_counter(
            shop.id, CounterChange(action="revoke", menu_code=main_code, code=code), ctx
        )
        with pytest.raises(HTTPException):
            await submit_cash(db, code, Submission(attempt=uuid4(), lines=[small]))
        assert await submit_cash(db, code, order) == created
        assert created["total"] == 5100 and created["status"] == "unpaid"
        assert created["token"] is None
        assert any(
            x["name"] == "Idli · Mini · 250 g" and x["tamil"] == "இட்லி · மினி · 250 g"
            for x in created["items"]
        )
        assert not (await board(db, shop.id))["orders"]
        assert await db.fetchval("""SELECT identity.token_day('2026-12-16 03:59+05:30','04:00')=date '2026-12-15'
          AND identity.token_day('2026-12-16 04:00+05:30','04:00')=date '2026-12-16'""")
        kitchen_staff = (db, "kitchen@example.com", key)
        kitchen_invite = Join(
            **await invite(
                Invite(id=shop.id, email=kitchen_staff[1], role="kitchen"), ctx
            )
        )
        assert await submit_cash(db, code, order) == created
        lookup = Counter(reference=created["reference"])
        assert await counter(shop.id, lookup, ctx) == created
        with pytest.raises(HTTPException):
            await counter(uuid4(), lookup, ctx)
        line.quantity = 3
        with pytest.raises(HTTPException):
            await submit_cash(db, code, order)
        order.attempt = uuid4()
        code = main_code
        item.revision = 1
        item.price_paise = 2600
        await save_menu(shop.id, item, ctx)
        with pytest.raises(HTTPException):
            await submit_cash(db, code, order)
        line.price = 2600
        item.revision = 2
        item.available = False
        await save_menu(shop.id, item, ctx)
        with pytest.raises(HTTPException):
            await submit_cash(db, code, order)
        assert (await quote(db, code, cart, instant))["total_paise"] == 2550
        mini.revision = 1
        mini.available = False
        await save_menu(shop.id, mini, ctx)
        assert (await quote(db, code, cart, instant))["status"] == "unavailable"
        mini.revision = 2
        mini.available = True
        await save_menu(shop.id, mini, ctx)
        mini.revision = 3
        mini.weight_grams = 500
        await save_menu(shop.id, mini, ctx)
        await rejected([small])
        assert (await quote(db, code, cart, instant))["status"] == "unavailable"
        small.weight_grams = 500
        assert (await quote(db, code, cart, instant))["total_paise"] == 2550
        item.revision = 3
        item.active = False
        await save_menu(shop.id, item, ctx)
        assert (await quote(db, code, cart, instant))["status"] == "unavailable"
        with pytest.raises(HTTPException):
            await submit_cash(db, code, Submission(attempt=uuid4(), lines=[small]))
        staff = (db, "staff@example.com", key)
        token = Join(
            **await invite(Invite(id=shop.id, email=staff[1], role="cashier"), ctx)
        )
        await switch(uuid4())
        with pytest.raises(HTTPException):
            await counter(shop.id, lookup, staff)
        await join(token, staff)
        with pytest.raises(HTTPException) as denied_rules:
            await save_rules(shop.id, rules, staff)
        assert denied_rules.value.status_code == 403
        lookup.tender = 5099
        with pytest.raises(HTTPException):
            await counter(shop.id, lookup, staff)
        lookup.tender = 10000
        receipt = await counter(shop.id, lookup, staff)
        assert receipt["counter"] == "Parcel"
        assert receipt["token"] == 1 and receipt["stage"] == "paid"
        assert receipt["status"] == "paid" and receipt["change"] == 4900
        assert await counter(shop.id, lookup, staff) == receipt
        lookup.tender = 11000
        with pytest.raises(HTTPException):
            await counter(shop.id, lookup, staff)
        await switch(uuid4())
        with pytest.raises(HTTPException):
            await board(db, shop.id)
        await join(kitchen_invite, kitchen_staff)
        view = await board(db, shop.id)
        assert view["role"] == "kitchen" and len(view["orders"]) == 1
        assert any(
            x["name"] == "Idli · Mini · 250 g" for x in view["orders"][0]["items"]
        )
        assert view["orders"][0]["counter"] == "Parcel"
        assert set(view["orders"][0]) == {
            "reference",
            "counter",
            "parcel",
            "token",
            "day",
            "stage",
            "received",
            "items",
        }
        assert set(view["orders"][0]["items"][0]) == {"name", "quantity", "category"}
        with pytest.raises(HTTPException):
            await counter(shop.id, lookup, kitchen_staff)
        preparing = Action(reference=lookup.reference, stage="preparing")
        ready = Action(reference=lookup.reference, stage="ready")
        collected = Action(reference=lookup.reference, stage="collected")
        with pytest.raises(HTTPException):
            await board(db, shop.id, ready)
        await board(db, shop.id, preparing)
        with pytest.raises(HTTPException):
            await board(db, shop.id, preparing)
        await board(db, shop.id, ready)
        with pytest.raises(HTTPException):
            await board(db, shop.id, collected)
        await switch(actor)
        assert not (await board(db, shop.id, collected))["orders"]
        assert (await counter(shop.id, Counter(reference=lookup.reference), ctx))[
            "stage"
        ] == "collected"
        lookup.tender = 10000
        with pytest.raises(HTTPException):
            await counter(shop.id, lookup, ctx)
        with pytest.raises(asyncpg.InsufficientPrivilegeError):
            async with db.transaction():
                await db.fetch("SELECT * FROM identity.cash_orders")
    finally:
        await tx.rollback()
        await db.close()


def test_cash_flow():
    asyncio.run(cash_flow())
