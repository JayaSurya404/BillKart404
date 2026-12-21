"""Replay existing Test Mode evidence in a rollback-only local transaction."""

import asyncio
import sys
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import asyncpg
import httpx2

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps/api"))
from gateway import enabled, inspect_order
from main import Settings


async def run():
    cfg = Settings()
    if cfg.environment != "local" or not enabled(cfg) or not __debug__:
        raise SystemExit("Requires local Razorpay Test Mode and enabled assertions")
    shop = cfg.razorpay_shop_id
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
        await db.execute("SET LOCAL lock_timeout='2s'")
        row = await db.fetchrow(
            """SELECT g.receipt,g.provider_order,o.total AS amount,o.gateway_payment,
                      o.method,o.token,e.event_hash,e.body_hash
               FROM identity.gateway_orders g JOIN identity.cash_orders o USING(shop_id,reference)
               JOIN identity.gateway_events e USING(receipt)
               WHERE g.shop_id=$1 AND NOT g.review AND g.due IS NULL
                 AND o.method IN ('card','upi') AND o.fulfilment='collected'
                 AND o.gateway_payment IS NOT NULL AND o.token IS NOT NULL
               ORDER BY e.seen_at DESC LIMIT 1""",
            shop,
        )
        if not row:
            raise SystemExit("Requires one collected sandbox sale with a stored event")
        receipt, order = row["receipt"], row["provider_order"]
        await db.execute("SET LOCAL ROLE bk_gateway")
        async with httpx2.AsyncClient(timeout=6, follow_redirects=False) as http:
            state = SimpleNamespace(settings=cfg, http=http, gateway=db)
            status, payment = await inspect_order(state, row)
        assert status == ("captured_card" if row["method"] == "card" else "captured")
        assert payment == row["gateway_payment"]
        await db.execute("RESET ROLE")
        # Rewind just the deduplication marker inside this transaction. Only
        # the original provider-read result and stored event digests are used.
        await db.execute(
            """UPDATE identity.gateway_orders SET due=clock_timestamp()
               WHERE shop_id=$1 AND receipt=$2 AND due IS NULL""",
            shop,
            receipt,
        )
        assert (
            await db.execute(
                "DELETE FROM identity.gateway_events WHERE receipt=$1 AND event_hash=$2",
                receipt,
                row["event_hash"],
            )
            == "DELETE 1"
        )
        await db.execute("SET LOCAL ROLE bk_gateway")

        async def claim():
            jobs = await db.fetch("SELECT * FROM identity.claim_upi_v2($1)", shop)
            return next(j["lease_id"] for j in jobs if j["receipt"] == receipt)

        async def wake(tenant):
            return await db.fetchval(
                "SELECT identity.wake_upi($1,$2,$3,$4)",
                tenant,
                order,
                row["event_hash"],
                row["body_hash"],
            )

        async def finish(lease):
            return await db.fetchval(
                "SELECT identity.finish_upi_v2($1,$2,$3,$4,$5,$6,$7)",
                shop,
                receipt,
                order,
                payment,
                row["amount"],
                status,
                lease,
            )

        old = await claim()
        assert not await wake(uuid4())
        assert await wake(shop)
        assert not await finish(old)
        current = await claim()
        assert await wake(shop)
        assert await finish(current)
        assert not await finish(current)
        await db.execute("RESET ROLE")
        assert await db.fetchval(
            """SELECT o.token=$2 AND o.gateway_payment=$3 AND NOT g.review
                AND g.due IS NULL AND g.lease_id IS NULL
                AND (SELECT count(*) FROM identity.journal j WHERE j.shop_id=g.shop_id
                 AND j.reference=g.reference AND j.kind='sale')=1
               FROM identity.gateway_orders g JOIN identity.cash_orders o USING(shop_id,reference)
               WHERE g.receipt=$1""",
            receipt,
            row["token"],
            payment,
        )
        # Exercise the post-switch review branch with that same verified
        # capture. Only the monitoring timestamp changes in this rollback.
        # This is not evidence of a provider-side race or a second charge.
        await db.execute(
            """UPDATE identity.gateway_orders SET switched_at=clock_timestamp(),
               due=clock_timestamp(),checks=0 WHERE receipt=$1""",
            receipt,
        )
        await db.execute("SET LOCAL ROLE bk_gateway")
        assert await finish(await claim())
        await db.execute("RESET ROLE")
        assert await db.fetchval(
            """SELECT g.review AND g.due IS NOT NULL AND o.token=$2 AND o.gateway_payment=$3
                AND (SELECT count(*) FROM identity.journal j WHERE j.shop_id=g.shop_id
                 AND j.reference=g.reference AND j.kind='sale')=1
               FROM identity.gateway_orders g JOIN identity.cash_orders o USING(shop_id,reference)
               WHERE g.receipt=$1""",
            receipt,
            row["token"],
            payment,
        )
        print(
            "Sandbox capture matched. Stale read, duplicate event, tenant, token, journal and review checks passed."
        )
    finally:
        await tx.rollback()
        await db.close()


if __name__ == "__main__":
    asyncio.run(run())
