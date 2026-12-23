import asyncio
import json
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import asyncpg
import pytest
from crm import change, normalize, privacy_input
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import HTTPException
from main import Settings
from menu import Category, save_menu
from public_menu import (
    CashLine,
    Counter,
    Sharing,
    Submission,
    counter,
    share,
    submit_cash,
)
from shops import save
from test_menu import dish
from test_shops import profile


def test_normalize():
    assert (
        normalize("090000 00000") == normalize("+91 (90000) 00000") == "+919000000000"
    )
    for invalid in ["0000000000", "abc", "1234567890", "+440000000000", "९०००००००००"]:
        with pytest.raises(HTTPException):
            normalize(invalid)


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
        cipher = AESGCM(bytes.fromhex(cfg.shop_key.get_secret_value()))
        ctx = (db, "owner@example.com", cipher)
        shop = profile()
        local = datetime.now(UTC) + timedelta(minutes=330)
        shop.days = set(range(7))
        shop.opens = (local - timedelta(hours=1)).strftime("%H:%M")
        shop.closes = (local + timedelta(hours=1)).strftime("%H:%M")
        owner, customer, other = uuid4(), uuid4(), uuid4()
        browser = str(uuid4())

        async def switch(user):
            await db.execute("SELECT set_config('billkart.user_id',$1,true)", str(user))

        async def act(op, browser_id=browser, **kw):
            return await change(
                db,
                cipher,
                privacy_input.validate_python({"action": op, **kw}),
                browser_id,
            )

        async def dashboard(op="list", case=None, s=shop.id):
            raw = await db.fetchval("SELECT identity.crm($1,$2,$3,0)", s, op, case)
            return json.loads(raw) if raw else None

        await switch(owner)
        await save(shop, ctx)
        cat = Category(
            kind="category", id=uuid4(), name="Food", active=True, revision=0
        )
        await save_menu(shop.id, cat, ctx)
        product = dish(cat.id)
        await save_menu(shop.id, product, ctx)
        code = (await share(shop.id, Sharing(enabled=True), ctx))["code"]
        assert code
        visit: dict = {}
        receipt: dict = {}
        for _ in range(2):
            await switch(owner)
            order = Submission(
                attempt=uuid4(), lines=[CashLine(id=product.id, quantity=1, price=2550)]
            )
            receipt = await submit_cash(db, code, order, browser)
            visit = {"attempt": order.attempt, "code": code, "consent": "visits-v1"}
            with pytest.raises(HTTPException):
                await act("visit", **visit)
            await counter(
                shop.id, Counter(reference=receipt["reference"], tender=2550), ctx
            )
            await switch(customer)
            with pytest.raises(HTTPException):
                await act("visit", str(uuid4()), **visit)
            assert await act("visit", **visit) == await act("visit", **visit)
        mine = await act("mine")
        p = mine["profiles"][0]
        assert len(p["visits"]) == 2 and not p["offers"]
        params = {"profile": p["id"], "revision": p["revision"]}
        await act("phone", **params, phone="9000000000", consent="visits-v1")
        params["revision"] += 1
        await act("opt_in", **params, consent="visits-v1")
        assert (await act("mine"))["profiles"][0]["offers"]
        await act("opt_out", **params)
        with pytest.raises(HTTPException):
            await act("opt_in", **params, consent="visits-v1")
        params["revision"] += 2
        await act("opt_in", **params, consent="visits-v1")
        params["revision"] += 1
        await act("phone", **params, phone="9100000000", consent="visits-v1")
        params["revision"] += 1
        assert not (await act("mine"))["profiles"][0]["offers"]
        await act("grievance", **params)
        history = (await act("mine"))["history"]
        case = UUID(next(e["id"] for e in history if e["kind"] == "grievance"))

        async def subscription(op, target=None):
            raw = await db.fetchval(
                "SELECT identity.subscription($1,$2,$3)", shop.id, op, target
            )
            return json.loads(raw) if raw else {}

        plan = UUID("00000000-0000-4000-8000-000000000011")
        await switch(other)
        assert not await subscription("trial", plan)
        assert not (await act("mine"))["profiles"]
        with pytest.raises(HTTPException):
            await act("access", **params)
        with pytest.raises(HTTPException):
            await act("visit", **visit)
        with pytest.raises(HTTPException):
            await act("erase", **params)
        assert await dashboard() is None
        assert await dashboard("export") is None
        await switch(owner)
        assert await dashboard(s=uuid4()) is None
        starter = await dashboard()
        assert starter and not starter["rows"] and not starter["cases"][0]["profile"]
        assert await dashboard("export") is None
        assert not await db.fetchval("SELECT identity.plan_admin('list','{}')")
        trial = await subscription("trial", plan)
        assert trial["credits"] == 20 and trial["access"] == "trial"
        assert (await subscription("trial", plan))["conflict"]
        assert len((await subscription("list"))["history"]) == 1
        data = await dashboard()
        assert data is not None
        assert data["repeat"] == 1 and data["rows"][0]["suffix"] == "00"
        assert not data["rows"][0]["offers"]
        for segment, expected in [("first", 0), ("recent", 1), ("repeat", 1)]:
            result = json.loads(
                await db.fetchval(
                    "SELECT identity.crm_v2($1,'list',NULL,0,0,$2)", shop.id, segment
                )
            )
            assert result["matching"] == len(result["rows"]) == expected
            assert result["profiles"] == 1 and result["caseCount"] == 1
        for hidden in [
            str(customer),
            "9000000000",
            receipt["reference"],
            "subject",
            "phone",
            "attempt",
        ]:
            assert hidden not in json.dumps(data)
        assert set(await dashboard("export") or {}) == {
            "profiles",
            "visits",
            "repeat",
            "recent",
        }
        assert (await dashboard("resolve", case) or {})["conflict"]
        assert (await subscription("cancel", uuid4()))["conflict"]
        assert (await subscription("cancel", UUID(trial["id"])))["credits"] == 0
        assert (await subscription("trial", plan))["conflict"]
        assert not (await dashboard() or {})["rows"]
        assert await dashboard("export") is None
        await dashboard("review", case)
        await dashboard("resolve", case)
        with pytest.raises(asyncpg.InsufficientPrivilegeError):
            async with db.transaction():
                await db.fetch("SELECT * FROM identity.customers")
        await switch(customer)
        report = await act("access", **params)
        assert report["profile"]["suffix"] == "00" and not report["profile"]["offers"]
        assert len(report["profile"]["visits"]) == 2
        assert report["history"][0]["kind"] == "access"
        for protected in (
            str(customer),
            str(shop.id),
            p["id"],
            "9000000000",
            "9100000000",
        ):
            assert protected not in json.dumps(report)
        await act("erase", **params)
        assert not (await act("mine"))["profiles"]
        with pytest.raises(HTTPException):
            await act("access", **params)
        with pytest.raises(HTTPException):
            await act("visit", **visit)
        await switch(owner)
        assert (await dashboard() or {})["profiles"] == 0
        assert (await counter(shop.id, Counter(reference=receipt["reference"]), ctx))[
            "status"
        ] == "paid"
        await db.execute("SELECT identity.purge_crm()")
    finally:
        await tx.rollback()
        await db.close()


def test_consent_and_shop_isolation():
    asyncio.run(exercise())
