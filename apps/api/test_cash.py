import asyncio
import hashlib
import json
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import asyncpg
import pytest
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import HTTPException
from finance import Refund, reserve
from kitchen import Action, board
from main import Settings
from menu import Category, Modifier, ServiceWindow, save_menu
from public_menu import (
    Assisted,
    Cancellation,
    Cart,
    CashLine,
    Counter,
    CounterChange,
    Rules,
    Sharing,
    Stock,
    Submission,
    assisted,
    cancel,
    counter,
    manage_counter,
    quote,
    save_rules,
    share,
    stock,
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
        room_sql = "SELECT identity.guest_room($1,$2,$3)"
        proof = hashlib.sha256(str(code).encode()).digest()
        room = await db.fetchval(room_sql, code, order.attempt, proof)
        assert room and len(room) == 64
        assert not await db.fetchval(room_sql, code, order.attempt, b"other")
        assert not await db.fetchval(room_sql, main_code, order.attempt, proof)
        assert not await db.fetchval(room_sql, code, uuid4(), proof)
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
        assert await db.fetchval("""SELECT identity.token_day('2026-12-15 23:59:59+05:30','00:00')=date '2026-12-15'
          AND identity.token_day('2026-12-16 00:00+05:30','00:00')=date '2026-12-16'""")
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
        for invalid in ((-1, 0, 0), (0, 1000000, 0)):
            with pytest.raises(HTTPException) as denied:
                await board(db, shop.id, pages=invalid)
            assert denied.value.status_code == 422
        assert any(
            x["name"] == "Idli · Mini · 250 g" for x in view["orders"][0]["items"]
        )
        assert view["orders"][0]["payment"] == "cash"
        assert view["cursor"] == view["paid_count"] == 1
        assert view["orders"][0]["counter"] == "Parcel"
        assert set(view["orders"][0]) == {
            "reference",
            "payment",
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
        with pytest.raises(HTTPException):
            await cancel(
                shop.id,
                Cancellation(reference=lookup.reference, stage="paid", reason="entry"),
                ctx,
            )
        after_collection = await board(db, shop.id, collected)
        assert not after_collection["orders"]
        assert after_collection["cursor"] == 4 and after_collection["paid_count"] == 1
        assert not await db.fetchval(room_sql, code, order.attempt, proof)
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


async def lifecycle():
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

        async def switch(uid):
            await db.execute("SELECT set_config('billkart.user_id',$1,true)", str(uid))

        actor = uuid4()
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
        count = Stock(id=item.id, units=1, revision=0)
        assert (await stock(shop.id, count, ctx))["revision"] == 1
        with pytest.raises(HTTPException):
            await stock(shop.id, count, ctx)
        staff = (db, "cashier@example.com", key)
        token = Join(
            **await invite(Invite(id=shop.id, email=staff[1], role="cashier"), ctx)
        )
        cashier_id = uuid4()
        await switch(cashier_id)
        with pytest.raises(HTTPException):
            await assisted(shop.id, Assisted(), staff)
        await join(token, staff)
        assert (await assisted(shop.id, Assisted(), staff))["code"] == str(code)
        with pytest.raises(HTTPException):
            await stock(shop.id, count, staff)
        line = CashLine(id=item.id, price=2550, quantity=1)
        ticket = Submission(attempt=uuid4(), lines=[line])
        body = Assisted(code=code, order=ticket)
        with pytest.raises(HTTPException):
            await assisted(uuid4(), body, staff)
        bill = await assisted(shop.id, body, staff)
        assert bill == await assisted(shop.id, body, staff)
        assert (
            bill["source"] == "staff"
            and bill["method"] == "cash"
            and bill["token"] is None
        )
        with pytest.raises(HTTPException):
            await submit_cash(db, code, ticket)
        cart = Cart(lines=[line])
        assert (await quote(db, code, cart, instant))["status"] == "unavailable"
        with pytest.raises(HTTPException):
            await submit_cash(db, code, Submission(attempt=uuid4(), lines=[line]))
        void = Cancellation(
            reference=bill["reference"], stage="pending", reason="duplicate"
        )
        with pytest.raises(HTTPException):
            await cancel(uuid4(), void, staff)
        assert (await cancel(shop.id, void, staff))["status"] == "cancelled"
        with pytest.raises(HTTPException):
            await counter(
                shop.id, Counter(reference=void.reference, tender=3000), staff
            )
        assert (await quote(db, code, cart, instant))["total_paise"] == 2550
        ticket.attempt = uuid4()
        qr = await submit_cash(db, code, ticket)
        await switch(actor)
        with pytest.raises(HTTPException):
            await stock(shop.id, Stock(id=item.id, units=0, revision=1), ctx)
        await switch(uuid4())
        with pytest.raises(HTTPException):
            await cancel(shop.id, void, staff)
        await switch(actor)
        pay = Counter(reference=qr["reference"], tender=3000)
        paid = await counter(shop.id, pay, ctx)
        assert paid["token"] == 1
        assert (
            await db.fetchval(
                "SELECT units FROM identity.stock WHERE shop_id=$1", shop.id
            )
            == 0
        )
        void.reference = qr["reference"]
        with pytest.raises(HTTPException):
            await cancel(shop.id, void, ctx)
        void.stage = "paid"
        await switch(cashier_id)
        with pytest.raises(HTTPException):
            await cancel(shop.id, void, staff)
        await switch(actor)
        cancelled = await cancel(shop.id, void, ctx)
        assert cancelled == await cancel(shop.id, void, ctx)
        assert (
            cancelled["stage"] == "cancelled"
            and cancelled["token"] == 1
            and cancelled["status"] == "paid"
        )
        assert (await submit_cash(db, code, ticket)) == cancelled
        assert not (await board(db, shop.id))["orders"]
        assert (
            await db.fetchval(
                "SELECT units FROM identity.stock WHERE shop_id=$1", shop.id
            )
            == 1
        )
        ticket.attempt = uuid4()
        next_bill = await assisted(shop.id, body, ctx)
        assert next_bill["source"] == "staff"
        pay.reference = next_bill["reference"]
        assert (await counter(shop.id, pay, ctx))["token"] == 2
        sql = "SELECT identity.finance_report($1,0)"
        initial = json.loads(await db.fetchval(sql, shop.id))
        assert initial["cash"] == 5100 and initial["alerts"] == 1
        ret = Refund(
            reference=void.reference,
            request_id=uuid4(),
            amount=500,
            balance=2550,
            method="cash",
            reason="cancelled",
            cash_returned=True,
        )
        assert await db.fetchval(sql, uuid4()) is None
        with pytest.raises(HTTPException):
            await reserve(db, uuid4(), ret)
        await switch(cashier_id)
        assert await db.fetchval(sql, shop.id) is None
        with pytest.raises(HTTPException):
            await reserve(db, shop.id, ret)
        await switch(actor)
        assert await reserve(db, shop.id, ret) == {"status": "processed"}
        assert await reserve(db, shop.id, ret) == {"status": "processed"}
        with pytest.raises(HTTPException):
            await reserve(db, shop.id, ret.model_copy(update={"amount": 501}))
        ret.request_id = uuid4()
        with pytest.raises(HTTPException):
            await reserve(db, shop.id, ret)
        ret.balance = 2050
        ret.amount = 2051
        with pytest.raises(HTTPException):
            await reserve(db, shop.id, ret)
        ret.amount = 2050
        await reserve(db, shop.id, ret)
        final = json.loads(await db.fetchval(sql, shop.id))
        assert final["cash"] == final["refunds"] == 2550 and final["alerts"] == 0
        assert len(final["journal"]) == 4 and final["gross"] == 5100
        acct = (db, "books@example.com", key)
        grant = Join(
            **await invite(Invite(id=shop.id, email=acct[1], role="accountant"), ctx)
        )
        await switch(uuid4())
        await join(grant, acct)
        assert json.loads(await db.fetchval(sql, shop.id))["role"] == "accountant"
        with pytest.raises(HTTPException):
            await reserve(db, shop.id, ret)
        await switch(actor)
        with pytest.raises(asyncpg.InsufficientPrivilegeError):
            async with db.transaction():
                await db.execute("DELETE FROM identity.journal")
        with pytest.raises(asyncpg.InsufficientPrivilegeError):
            async with db.transaction():
                await db.fetch("SELECT * FROM identity.finance_claim($1)", shop.id)
        # Database handoff only. No provider replies or payment success fixtures.
        await stock(shop.id, Stock(id=item.id, units=2, revision=4), ctx)
        ticket.attempt = uuid4()
        pending = await submit_cash(db, code, ticket, "same-browser")
        ref = pending["reference"]
        claim = "SELECT identity.begin_upi($1,$2,$3,$4,$5)"
        proof = hashlib.sha256((str(code) + "same-browser").encode()).digest()
        assert not await db.fetchval(claim, uuid4(), ref, code, ticket.attempt, proof)
        assert not await db.fetchval(
            claim, shop.id, ref, code, ticket.attempt, b"wrong"
        )
        assert not await db.fetchval(claim, shop.id, ref, None, None, None)
        first = json.loads(
            await db.fetchval(claim, shop.id, ref, code, ticket.attempt, proof)
        )
        second = json.loads(
            await db.fetchval(claim, shop.id, ref, code, ticket.attempt, proof)
        )
        assert (
            first["create"]
            and not second["create"]
            and first["receipt"] == second["receipt"]
        )
        assert first["amount"] == 2550
        status = await submit_cash(
            db, code, Submission(attempt=ticket.attempt), "same-browser"
        )
        assert (
            status["method"] == "upi"
            and status["token"] is None
            and status["status"] == "unpaid"
        )
        assert status == await counter(shop.id, Counter(reference=ref), ctx)
        with pytest.raises(HTTPException):
            await counter(shop.id, Counter(reference=ref, tender=3000), ctx)
        with pytest.raises(HTTPException):
            await cancel(
                shop.id,
                Cancellation(reference=ref, stage="pending", reason="customer"),
                ctx,
            )
        with pytest.raises(asyncpg.InsufficientPrivilegeError):
            async with db.transaction():
                await db.execute(
                    "SELECT identity.finish_upi($1,$2,NULL,NULL,0,'review')",
                    shop.id,
                    uuid4(),
                )
        ticket.attempt = uuid4()
        staff_bill = await assisted(shop.id, body, ctx)
        await switch(cashier_id)
        assert not await db.fetchval(
            claim, shop.id, staff_bill["reference"], None, None, None
        )
        await switch(actor)
        assert await db.fetchval(
            claim, shop.id, staff_bill["reference"], None, None, None
        )
        assert len((await board(db, shop.id))["orders"]) == 1
    finally:
        await tx.rollback()
        await db.close()


def test_cash_does_not_accept_payment_overrides():
    with pytest.raises(ValidationError):
        Submission.model_validate(
            {"attempt": uuid4(), "method": "upi", "status": "paid", "token": 1}
        )
    with pytest.raises(ValidationError):
        Counter.model_validate(
            {"reference": "ABC1234567", "method": "upi", "tender": 4500}
        )


def test_lifecycle():
    asyncio.run(lifecycle())


def test_cash_flow():
    asyncio.run(cash_flow())
