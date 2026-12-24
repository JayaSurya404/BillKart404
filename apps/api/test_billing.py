import asyncio
from datetime import date
from uuid import uuid4

import asyncpg
import pytest
from billing import (
    Adjust,
    Credit,
    CreditPreview,
    Drawer,
    Line,
    Sale,
    Setup,
    Turn,
    View,
    fy,
    portion,
    priced,
    register,
)
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import HTTPException
from main import Settings
from menu import Category, save_menu
from pydantic import ValidationError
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
        partial = CreditPreview(
            action="credit_preview",
            original=bill["number"],
            lines=[Line(id=item.id, qty=50)],
        )
        assert partial.lines is not None
        preview = await run(partial)
        assert preview["total"] == 255 and not preview["final_credit"]
        part = credit.model_copy(
            update={
                "lines": partial.lines,
                "confirm": preview["quote"],
                "request": uuid4(),
            }
        )
        note = await run(part)
        assert note == await run(part)
        assert note["total"] == 255 and (await run(view))["closing"] == {
            "external_upi": 383
        }
        for invalid in (
            credit,
            part.model_copy(update={"request": uuid4()}),
            partial.model_copy(update={"lines": [Line(id=item.id, qty=76)]}),
            partial.model_copy(update={"lines": partial.lines * 2}),
        ):
            with pytest.raises(HTTPException):
                await run(invalid)
        rest = await run(
            CreditPreview(action="credit_preview", original=bill["number"])
        )
        assert (
            rest["final_credit"]
            and rest["total"] == 383
            and rest["lines"][0]["qty"] == 75
        )
        credit.confirm = rest["quote"]
        note = await run(credit)
        assert note == await run(credit)
        assert (await run(view))["closing"] == {"external_upi": 0}
        credit.request = uuid4()
        with pytest.raises(HTTPException):
            async with db.transaction():
                await run(credit)
        assert await run(original) == bill
        # An untouched receipt still accepts a legacy full return and retries.
        sale.confirm = None
        sale.payment = "cash"
        sale.request = uuid4()
        sale.confirm = (await run(sale))["quote"]
        cash = await run(sale)
        legacy = Credit(
            action="credit",
            original=cash["number"],
            returned=True,
            request=uuid4(),
            reason="cancelled",
        )
        assert (await run(view))["drawer"]["expected"] == 5500 + cash["total"]
        assert await run(legacy) == await run(legacy)
        assert (await run(view))["drawer"]["expected"] == 5500
        assert not (await run(view))["turns"]
        # Keep an open service token through partial returns.
        sale.confirm = None
        sale.request = uuid4()
        sale.confirm = (await run(sale))["quote"]
        service = await run(sale)
        first = partial.model_copy(update={"original": service["number"]})
        first_quote = await run(first)
        await run(
            part.model_copy(
                update={
                    "request": uuid4(),
                    "original": service["number"],
                    "confirm": first_quote["quote"],
                }
            )
        )
        assert (await run(view))["turns"][0]["number"] == service["number"]
        balance = await run(
            CreditPreview(action="credit_preview", original=service["number"])
        )
        await run(
            credit.model_copy(
                update={
                    "request": uuid4(),
                    "original": service["number"],
                    "confirm": balance["quote"],
                }
            )
        )
        assert not (await run(view))["turns"]
        assert (await run(view))["drawer"]["expected"] == 5500
        # Bypass client validation to check the durable cap and duplicate position.
        for offset in (bill["total"], 0):
            with pytest.raises(asyncpg.IntegrityConstraintViolationError):
                async with db.transaction():
                    await db.execute(
                        """INSERT INTO identity.bills
                      (shop_id,number,request,digest,issued,original,payment,total,tax,sealed,prior_credit)
                      SELECT shop_id,'CN/TEST', $3,digest,issued,number,payment,1,0,sealed,$4 FROM identity.bills
                      WHERE shop_id=$1 AND number=$2""",
                        shop.id,
                        bill["number"],
                        uuid4(),
                        offset,
                    )
        before = await run(view)
        # Issue real local bills for products beyond the first page.
        for i in range(42):
            product = dish(cat.id)
            product.name = f"Tea {i:02}"
            await save_menu(shop.id, product, ctx)
            order = Sale(
                action="sale",
                request=uuid4(),
                payment="cash",
                service=True,
                lines=[Line(id=product.id, qty=1)],
            )
            order.confirm = (await run(order))["quote"]
            await run(order)
            await run(
                Drawer(
                    action="drawer",
                    day=state["day"],
                    revision=i + 5,
                    request=uuid4(),
                    kind="in",
                    amount=1,
                    expected=5500 + (i + 1) * 2550 + i,
                )
            )
        first = await run(view)
        second = await run(
            View.model_validate(
                {
                    "action": "view",
                    "pages": {"items": 1, "docs": 1, "turns": 1, "drawer": 1},
                }
            )
        )
        assert first["more_items"] and not second["more_items"]
        assert (
            first["totals"]
            == second["totals"]
            == {"docs": len(before["docs"]) + 42, "turns": 42, "drawer": 47}
        )
        assert first["drawer"]["latest"] == second["drawer"]["latest"]
        assert second["drawer"]["expected"] == 5500 + 42 * 2551
        assert (
            first["closing"]
            == second["closing"]
            == {"cash": 42 * 2550, "external_upi": 0}
        )
        assert first["gross"] == second["gross"] == 42 * 2550 + before["gross"]
        for group, key, total in [
            ("items", "id", 43),
            ("docs", "number", len(before["docs"]) + 42),
            ("turns", "number", 42),
        ]:
            assert len(first[group]) == 40
            assert len({r[key] for r in first[group] + second[group]}) == total
        assert len(second["drawer"]["entries"]) == 7
        assert first["tax"] == second["tax"]
        assert first["drawer"]["expected"] == second["drawer"]["expected"]
        assert (
            first["drawer"]["entries"][-1]["seq"]
            == second["drawer"]["entries"][0]["seq"] + 1
        )
        # A retry outside the visible history must not append another movement.
        oldest = second["drawer"]["entries"][-1]
        retry = Drawer(
            action="drawer",
            day=first["day"],
            revision=oldest["seq"] - 1,
            request=oldest["request"],
            kind=oldest["kind"],
            amount=oldest["amount"],
            expected=oldest["expected"],
        )
        assert (await run(retry))["ok"]
        assert (await run(view))["totals"]["drawer"] == 47
        assert (await run(View(action="view", query="tea 41")))["items"] == second[
            "items"
        ][-1:]
        assert (await run(View(action="view", query="00123")))["items"][0][
            "id"
        ] == item.id
        assert (await run(View(action="view", query="%")))["items"] == []
        assert second["credits"] == first["credits"] == before["credits"]
        assert await run(original) == bill
        # Validate one sale across catalogue pages without posting another payment.
        cross_page = Sale(
            action="sale",
            request=uuid4(),
            payment="cash",
            service=False,
            lines=[
                Line(id=first["items"][-1]["id"], qty=1),
                Line(id=second["items"][-1]["id"], qty=1),
            ],
        )
        assert (await run(cross_page))["total"] == 5100
        ticket = second["turns"][-1]
        await run(
            Turn(
                action="turn",
                number=ticket["number"],
                stage="serving",
                revision=ticket["revision"],
            )
        )
        assert (await run(view))["serving"]
        assert (await run(View(action="view", query="id")))["items"][0]["id"] == item.id
        stale = await run(
            View.model_validate(
                {"action": "view", "pages": {"items": 999999, "docs": 999999}}
            )
        )
        assert stale["pages"]["items"] == 0 and stale["pages"]["docs"] == 1
        with pytest.raises(asyncpg.InsufficientPrivilegeError):
            async with db.transaction():
                await db.execute("DELETE FROM identity.bills")
        await db.execute("SELECT set_config('billkart.user_id',$1,true)", str(uuid4()))
        assert not await db.fetch(
            "SELECT * FROM identity.bills WHERE shop_id=$1", shop.id
        )
        with pytest.raises(HTTPException):
            await run(original)
        with pytest.raises(HTTPException):
            await run(View(action="view", query="tea 41"))
    finally:
        await tx.rollback()
        await db.close()


def test_register_page_bounds():
    for value in (-1, 1000000, True, 1.5, "2"):
        with pytest.raises(ValidationError):
            View.model_validate({"action": "view", "pages": {"docs": value}})
    for term in ("x" * 121, "bad\x00query"):
        with pytest.raises(ValidationError):
            View(action="view", query=term)


def test_register():
    asyncio.run(exercise())


@pytest.mark.parametrize("rate", [0, 500, 1200, 1800, 2800])
def test_return_rounding(rate):
    line = priced(
        {
            "id": uuid4(),
            "name": "Test",
            "weight_grams": 500,
            "price_paise": 12751,
            "hsn": "0901",
            "rate": rate,
            "sku": None,
            "available": True,
            "active": True,
        },
        137,
        "Regular",
    )
    parts = [portion(line, 0, 1), portion(line, 1, 69), portion(line, 70, 67)]
    for field in ("total", "base", "cgst", "sgst"):
        assert all(p[field] >= 0 for p in parts)
        assert sum(p[field] for p in parts) == line[field]


async def print_examples():
    # Local, rollback-only examples. Return just the documents required by the renderer.
    cfg = Settings()  # pyright: ignore[reportCallIssue]
    assert cfg.environment == "local"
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
        shop.name = "Madurai Sample Store"
        shop.tax = "Regular"
        shop.gstin = "33AAAAA0000A1Z0"
        await save(shop, ctx)
        cat = Category(
            kind="category", id=uuid4(), name="Demo", active=True, revision=0
        )
        await save_menu(shop.id, cat, ctx)
        lines = []
        for i, rate in enumerate([500, 1800, 0]):
            item = dish(cat.id)
            item.name = ["Demo item A", "Demo item B", "Demo item C"][i]
            item.price_paise = [10500, 11800, 1500][i]
            await save_menu(shop.id, item, ctx)
            await register(
                shop.id,
                Setup(
                    action="setup",
                    id=item.id,
                    revision=0,
                    sku=f"DEMO{i}",
                    barcode=f"0012{i}",
                    rate=rate,
                    hsn="0000",
                ),
                ctx,
            )
            lines.append(Line(id=item.id, qty=2))
        sale = Sale(
            action="sale", request=uuid4(), payment="cash", lines=lines, service=False
        )
        sale.confirm = (await register(shop.id, sale, ctx))["quote"]
        invoice = await register(shop.id, sale, ctx)
        selected = [Line(id=lines[0].id, qty=1), lines[1]]
        preview = await register(
            shop.id,
            CreditPreview(
                action="credit_preview", original=invoice["number"], lines=selected
            ),
            ctx,
        )
        note = await register(
            shop.id,
            Credit(
                action="credit",
                request=uuid4(),
                reason="return",
                returned=True,
                original=invoice["number"],
                lines=selected,
                confirm=preview["quote"],
            ),
            ctx,
        )
        state = await register(shop.id, View(action="view"), ctx)
        assert state["tax"] == 500 and state["drawer"]["expected"] == 13500
        return [invoice, note]
    finally:
        await tx.rollback()
        await db.close()


def test_mixed_rates():
    invoice, note = asyncio.run(print_examples())
    assert (invoice["total"], invoice["tax"]) == (47600, 4600)
    assert (note["total"], note["tax"]) == (34100, 4100)
