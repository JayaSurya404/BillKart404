"""Run with the staff API on port 8000. Uses isolated local DB and Redis fixtures."""

import asyncio
import sys
from pathlib import Path
from uuid import uuid4

import asyncpg
from redis.asyncio import Redis
from websockets.asyncio.client import connect

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps" / "api"))
from kitchen import issue
from main import Settings


async def check():
    cfg = Settings()
    shop, owner, worker = uuid4(), uuid4(), uuid4()
    db = await asyncpg.connect(
        host="127.0.0.1",
        port=cfg.postgres_port,
        database="billkart",
        user="billkart",
        password=cfg.postgres_password.get_secret_value(),
    )
    try:
        async with db.transaction():
            await db.execute(
                "INSERT INTO identity.shops VALUES($1,'Disposable access test')", shop
            )
            handle = await db.fetchval(
                """INSERT INTO identity.memberships(shop_id,user_id,role)
                VALUES($1,$2,'kitchen') RETURNING access_id""",
                shop,
                worker,
            )
            await db.execute(
                "INSERT INTO identity.memberships(shop_id,user_id,role) VALUES($1,$2,'owner')",
                shop,
                owner,
            )
        async with Redis(
            host="127.0.0.1",
            port=cfg.redis_port,
            password=cfg.redis_password.get_secret_value(),
        ) as cache:
            tickets = [
                (await issue(cache, f"{shop}:{worker}"))["ticket"] for _ in range(2)
            ]
        url = "ws://127.0.0.1:8000/v1/live"
        origin = "http://127.0.0.1:3000"
        async with connect(url, origin=origin) as ws:
            await ws.send(tickets[0])
            assert await asyncio.wait_for(ws.recv(), 5) == "refresh"
            async with db.transaction():
                await db.execute("SET LOCAL ROLE bk_identity")
                await db.execute(
                    "SELECT set_config('billkart.user_id',$1,true)", str(owner)
                )
                assert await db.fetchval(
                    "SELECT identity.staff_remove($1,$2,false)", shop, handle
                )
            async with connect(url, origin=origin) as late:
                await late.send(tickets[1])
                await asyncio.wait_for(late.wait_closed(), 5)
                assert late.close_code == 1008
            await asyncio.wait_for(ws.wait_closed(), 20)
            assert ws.close_code == 1008
        assert (
            await db.fetchval(
                "SELECT count(*) FROM identity.events WHERE shop_id=$1 AND actor=$2 AND action=$3",
                shop,
                owner,
                "staff.revoke:kitchen:" + str(handle),
            )
            == 1
        )
        print(
            "Revocation closed idle and pre-issued connections with 1008 and recorded one event"
        )
    finally:
        async with db.transaction():
            for table in ("staff_cutoffs", "events", "memberships"):
                await db.execute(f"DELETE FROM identity.{table} WHERE shop_id=$1", shop)
            await db.execute("DELETE FROM identity.shops WHERE id=$1", shop)
        await db.close()


asyncio.run(check())
