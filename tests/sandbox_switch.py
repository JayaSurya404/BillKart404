"""Opt-in local DB rollback and real Razorpay Test Mode. Creates one unpaid provider order."""

import asyncio
import sys
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import asyncpg
import httpx2
from fastapi import HTTPException

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps/api"))
from main import Settings
from gateway import SwitchCash, collect_unused, enabled, provider


async def run():
    cfg = Settings()
    if not enabled(cfg) or sys.argv[1:] != ["--create-test-order"]:
        raise SystemExit(
            "Requires explicit --create-test-order and a configured sandbox"
        )
    db = await asyncpg.connect(
        host="127.0.0.1",
        port=cfg.postgres_port,
        user="billkart",
        database="billkart",
        password=cfg.postgres_password.get_secret_value(),
    )
    tx = db.transaction()
    await tx.start()
    try:
        s = cfg.razorpay_shop_id
        actor = uuid4()
        await db.execute(
            "INSERT INTO identity.memberships(shop_id,user_id,role) VALUES($1,$2,'cashier')",
            s,
            actor,
        )
        await db.execute("SELECT set_config('billkart.user_id',$1,true)", str(actor))
        ref = await db.fetchval(
            """INSERT INTO identity.cash_orders(shop_id,link,attempt,request,items,total,source,created_by)
            VALUES($1,gen_random_uuid(),gen_random_uuid(),'[]','[]',1500,'staff',$2) RETURNING reference""",
            s,
            actor,
        )
        receipt = await db.fetchval(
            "SELECT (identity.begin_upi($1,$2,NULL,NULL,NULL)->>'receipt')::uuid",
            s,
            ref,
        )
        await db.execute("SET LOCAL ROLE bk_gateway")
        async with httpx2.AsyncClient(timeout=6, follow_redirects=False) as http:
            state = SimpleNamespace(settings=cfg, http=http, gateway=db)
            order = await provider(
                state,
                payload={"amount": 1500, "currency": "INR", "receipt": str(receipt)},
            )
            assert order["status"] == "created" and order["amount"] == 1500
            assert await db.fetchval(
                "SELECT identity.bind_upi($1,$2,$3,1500)", s, receipt, order["id"]
            )
            body = SwitchCash(reference=ref, expected=1500, tender=2000)

            async def denied(shop, user, attempt):
                try:
                    await collect_unused(state, shop, user, attempt)
                except HTTPException as exc:
                    assert exc.status_code == 409
                    return
                raise AssertionError("Unsafe switch")

            await denied(uuid4(), actor, body)
            await denied(s, uuid4(), body)
            await denied(s, actor, body.model_copy(update={"tender": 1000}))
            paid = await collect_unused(state, s, actor, body)
            assert paid["method"] == "cash" and paid["token"] and paid["change"] == 500
            await denied(s, actor, body)
            await db.execute("RESET ROLE")
            assert (
                await db.fetchval(
                    "SELECT count(*) FROM identity.journal WHERE shop_id=$1 AND reference=$2 AND debit='drawer'",
                    s,
                    ref,
                )
                == 1
            )
            assert await db.fetchval(
                "SELECT switched_at IS NOT NULL FROM identity.gateway_orders WHERE receipt=$1",
                receipt,
            )
            print(
                "Test Mode unused order, tenant denial, role denial, tender, token, change, journal and replay passed"
            )
    finally:
        await tx.rollback()
        await db.close()


if __name__ == "__main__":
    asyncio.run(run())
