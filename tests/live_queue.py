"""Local integration smoke test. From the repo root run uv run --frozen python tests/live_queue.py."""

import asyncio
import secrets
import socket
import subprocess
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4

import asyncpg
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import HTTPException
from redis.asyncio import Redis
from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps" / "api"))
from finance import Refund
from finance import reserve as reserve_refund
from kitchen import CHANNEL, Action, board, deliver, issue
from main import Settings
from menu import Category, Modifier, ServiceWindow, save_menu
from public_menu import (
    Cancellation,
    CashLine,
    Counter,
    CounterChange,
    Rules,
    Sharing,
    Stock,
    Submission,
    cancel,
    counter,
    manage_counter,
    save_rules,
    share,
    stock,
    submit_cash,
)
from redis.exceptions import RedisError
from shops import save
from test_menu import dish
from test_shops import profile


async def run():
    cfg = Settings()
    shop = profile()
    now = datetime.now(UTC) + timedelta(minutes=330)
    shop.days = set(range(7))
    shop.name = "Isolated queue test"
    shop.opens = (now - timedelta(hours=1)).strftime("%H:%M")
    shop.closes = (now + timedelta(hours=1)).strftime("%H:%M")
    actor = uuid4()
    key = AESGCM(bytes.fromhex(cfg.shop_key.get_secret_value()))
    async with (
        asyncpg.create_pool(
            host="127.0.0.1",
            port=cfg.postgres_port,
            user="bk_identity",
            database="billkart",
            password=cfg.identity_password.get_secret_value(),
            min_size=1,
            max_size=8,
        ) as pool,
        Redis(
            host="127.0.0.1",
            port=cfg.redis_port,
            password=cfg.redis_password.get_secret_value(),
        ) as cache,
        cache.pubsub() as pub,
    ):

        async def owner(db):
            await db.execute(
                "SELECT set_config('billkart.user_id',$1,true)", str(actor)
            )
            return db, "owner@example.com", key

        await pub.subscribe(CHANNEL)
        async with pool.acquire() as db, db.transaction():
            ctx = await owner(db)
            await save(shop, ctx)
            cat = Category(
                kind="category", id=uuid4(), name="Test", active=True, revision=0
            )
            cat.schedule = [
                ServiceWindow(days=list(range(7)), opens=shop.opens, closes=shop.closes)
            ]
            await save_menu(shop.id, cat, ctx)
            item = dish(cat.id)
            await save_menu(shop.id, item, ctx)
            large = dish(cat.id)
            large.parent_id = item.id
            large.name = "Large"
            large.tamil = "பெரியது"
            large.price_paise = 4200
            large.weight_grams = 1000
            await save_menu(shop.id, large, ctx)
            extra = Modifier(
                kind="modifier",
                id=uuid4(),
                product_id=large.id,
                name="Ghee",
                tamil="நெய்",
                price_paise=500,
                active=True,
                available=True,
                revision=0,
            )
            await save_menu(shop.id, extra, ctx)
            root = (await share(shop.id, Sharing(enabled=True), ctx))["code"]
            assert root
            for name in ("Dining", "Parcel"):
                await manage_counter(
                    shop.id,
                    CounterChange(action="create", label=name, menu_code=root),
                    ctx,
                )
            routes = await db.fetch(
                "SELECT code,label FROM identity.counter_links WHERE shop_id=$1",
                shop.id,
            )
            assert len(routes) == 2
        try:

            async def pay(route, external=None):
                code = route["code"]
                async with pool.acquire() as db, db.transaction():
                    ctx = await owner(db)
                    order = Submission(
                        attempt=uuid4(),
                        lines=[
                            CashLine(
                                id=large.id,
                                weight_grams=1000,
                                quantity=1,
                                price=large.price_paise + 500,
                                modifiers=[extra.id],
                            )
                        ],
                    )
                    ref = (await submit_cash(db, code, order))["reference"]
                    if external:
                        body = Counter(reference=ref, external=external, expected=4700)
                        receipt = await counter(shop.id, body, ctx)
                        assert receipt["method"] == external
                        assert receipt["tender"] is receipt["change"] is None
                        assert receipt == await counter(shop.id, body, ctx)
                        raise RollbackProbe
                    body = Counter(reference=ref, tender=5000)
                    receipt = await counter(shop.id, body, ctx)
                    assert receipt == await counter(shop.id, body, ctx)
                    assert receipt["items"][0]["name"] == "Idli · Large · 1 kg + Ghee"
                    assert receipt["change"] == 300
                    assert receipt["counter"] == route["label"]
                    return receipt["token"]

            class RollbackProbe(Exception):
                pass

            for method in ("external_card", "external_upi"):
                try:
                    await pay(routes[0], method)
                except RollbackProbe:
                    continue
                raise AssertionError("Expected a rolled back external receipt")
            print("Both staff-recorded tenders and retries passed")

            async def require_denial(ws):
                try:
                    await asyncio.wait_for(ws.recv(), 20)
                except ConnectionClosed as closed:
                    assert closed.rcvd and closed.rcvd.code == 1008
                else:
                    raise AssertionError("Revoked kitchen session received a frame")

            async def attach(ws):
                ticket = await issue(cache, f"{shop.id}:{actor}")
                await ws.send(ticket["ticket"])
                assert await asyncio.wait_for(ws.recv(), 5) == "refresh"
                async with pool.acquire() as db, db.transaction():
                    await owner(db)
                    return await board(db, shop.id)

            url = "ws://127.0.0.1:8000/v1/live"
            origin = "http://127.0.0.1:3000"
            async with connect(url, origin=origin) as primary:
                initial = await attach(primary)
                async with connect(url, origin=origin) as second:
                    baseline = await attach(second)
                    assert initial == baseline and baseline["paid_count"] == 0
                tokens = await asyncio.gather(*(pay(routes[i % 2]) for i in range(16)))
                assert await asyncio.wait_for(primary.recv(), 10) == "refresh"
                async with connect(url, origin=origin) as restored:
                    recovered = await attach(restored)
                    assert recovered["paid_count"] - baseline["paid_count"] == 16
                    assert sorted(o["token"] for o in recovered["orders"]) == sorted(
                        tokens
                    )
            print("Second kitchen socket recovered all missed payments after reconnect")
            assert sorted(tokens) == list(range(1, 17))
            async with asyncio.timeout(10):
                async for event in pub.listen():
                    if event["type"] == "message" and event["data"].decode() == str(
                        shop.id
                    ):
                        break
            async with pool.acquire() as db, db.transaction():
                await owner(db)
                first = await board(db, shop.id)
                assert first["cursor"] == recovered["cursor"]
                assert first["cursor"] == first["paid_count"] == 16
                orders = first["orders"]
                assert len(orders) == 16
                assert sum(o["counter"] == "Dining" for o in orders) == 8
                assert sum(o["counter"] == "Parcel" for o in orders) == 8
                assert all(
                    o["items"][0]["name"] == "Idli · Large · 1 kg + Ghee"
                    for o in orders
                )
                for stage in ["preparing", "ready", "collected"]:
                    await board(
                        db,
                        shop.id,
                        Action(reference=orders[0]["reference"], stage=stage),
                    )
                latest = await board(db, shop.id)
                assert len(latest["orders"]) == 15
                assert latest["cursor"] == 19 and latest["paid_count"] == 16
                # A bound, non-listening local port fails only this publisher.
                # Keep the fixture transitions locked until the real worker can retry.
                with socket.socket() as blocked:
                    blocked.bind(("127.0.0.1", 0))
                    async with Redis(
                        host="127.0.0.1",
                        port=blocked.getsockname()[1],
                        socket_connect_timeout=0.2,
                    ) as offline:
                        try:
                            async with db.transaction():
                                await deliver(db, offline)
                        except RedisError:
                            pass
                        else:
                            raise AssertionError("Expected a failed publish")
                signals = await db.fetch("SELECT * FROM identity.live_batch()")
                rooms = [r["room"] for r in signals if r["shop_id"] == shop.id]
                assert len(rooms) >= 3 and all(rooms)
            async with asyncio.timeout(10):
                async for event in pub.listen():
                    if (
                        event["type"] == "message"
                        and event["data"].decode() == "guest-" + rooms[-1]
                    ):
                        break
            print(
                "Failed Redis publish retained transitions and real worker delivered guest refresh"
            )

            async def return_cash():
                async with pool.acquire() as db, db.transaction():
                    await owner(db)
                    try:
                        await reserve_refund(
                            db,
                            shop.id,
                            Refund(
                                reference=orders[0]["reference"],
                                request_id=uuid4(),
                                method="cash",
                                amount=3000,
                                balance=4700,
                                reason="return",
                                cash_returned=True,
                            ),
                        )
                        return 1
                    except HTTPException as exc:
                        assert exc.status_code == 409
                        return 0

            assert sum(await asyncio.gather(*(return_cash() for _ in range(8)))) == 1
            print("One cash return across eight stale balance claims passed")
            async with pool.acquire() as db, db.transaction():
                await save_rules(
                    shop.id,
                    Rules(revision=0, fee=0, percent=10, minimum=0, cap=500, daily=1),
                    await owner(db),
                )

            async def claim(route):
                async with pool.acquire() as db:
                    try:
                        return (
                            await submit_cash(
                                db,
                                route["code"],
                                Submission(
                                    attempt=uuid4(),
                                    saving=255,
                                    lines=[
                                        CashLine(id=item.id, price=2550, quantity=1)
                                    ],
                                ),
                            )
                        )["saving"]
                    except HTTPException as exc:
                        assert exc.status_code == 409
                        return 0

            assert (
                sum(await asyncio.gather(*(claim(routes[i % 2]) for i in range(8))))
                == 255
            )
            print("One final offer across eight concurrent claims passed")
            async with pool.acquire() as db, db.transaction():
                await stock(
                    shop.id, Stock(id=large.id, units=1, revision=0), await owner(db)
                )

            async def reserve(route):
                async with pool.acquire() as db:
                    try:
                        return await submit_cash(
                            db,
                            route["code"],
                            Submission(
                                attempt=uuid4(),
                                lines=[
                                    CashLine(
                                        id=large.id,
                                        weight_grams=1000,
                                        price=4200,
                                        quantity=1,
                                    )
                                ],
                            ),
                        )
                    except HTTPException as exc:
                        assert exc.status_code == 409
                        return None

            reservations = await asyncio.gather(
                *(reserve(routes[i % 2]) for i in range(8))
            )
            won = [r for r in reservations if r]
            assert len(won) == 1
            ref = won[0]["reference"]

            async def race(receive):
                async with pool.acquire() as db, db.transaction():
                    ctx = await owner(db)
                    try:
                        if receive:
                            return await counter(
                                shop.id, Counter(reference=ref, tender=5000), ctx
                            )
                        return await cancel(
                            shop.id,
                            Cancellation(
                                reference=ref, stage="pending", reason="entry"
                            ),
                            ctx,
                        )
                    except HTTPException as exc:
                        assert exc.status_code == 409
                        return None

            receipt, void = await asyncio.gather(race(True), race(False))
            assert bool(receipt) != bool(void)
            async with pool.acquire() as db, db.transaction():
                ctx = await owner(db)
                current = await counter(shop.id, Counter(reference=ref), ctx)
                assert current == (receipt or void)
                assert await db.fetchval(
                    "SELECT units FROM identity.stock WHERE shop_id=$1", shop.id
                ) == (0 if receipt else 1)
            print(
                "Eight claims for one unit, payment versus cancellation and durable readback passed"
            )
            print(
                "16 unique sequential tokens, retries, Redis delivery and queue transitions passed"
            )
            # Join through the normal grant path and hold a second unused ticket.
            staff, digest = uuid4(), secrets.token_bytes(32)
            async with pool.acquire() as db, db.transaction():
                await owner(db)
                assert await db.fetchval(
                    "SELECT identity.staff_invite($1,'kitchen',$2,'test')",
                    shop.id,
                    digest,
                )
                await db.execute(
                    "SELECT set_config('billkart.user_id',$1,true)", str(staff)
                )
                assert await db.fetchval("SELECT identity.join_shop($1)", digest)
                grant = await db.fetchval(
                    "SELECT access_id FROM identity.memberships WHERE shop_id=$1",
                    shop.id,
                )
                assert grant
            claim = f"{shop.id}:{staff}"
            async with connect(url, origin=origin) as active:
                await active.send((await issue(cache, claim))["ticket"])
                assert await asyncio.wait_for(active.recv(), 5) == "refresh"
                unused = await issue(cache, claim)
                async with pool.acquire() as db, db.transaction():
                    await owner(db)
                    assert await db.fetchval(
                        "SELECT identity.staff_remove($1,$2,false)", shop.id, grant
                    )
                async with connect(url, origin=origin) as reconnect:
                    await reconnect.send(unused["ticket"])
                    await asyncio.gather(
                        require_denial(active), require_denial(reconnect)
                    )
            print("Revoked kitchen socket and pre-issued reconnect ticket denied")
        finally:
            # The application role cannot delete orders. Clean only this run's random fixture.
            tables = [
                "queue_events",
                "token_sequences",
                "cash_orders",
                "public_menus",
                "modifiers",
                "products",
                "categories",
                "settings",
                "staff_cutoffs",
                "memberships",
                "events",
            ]
            cleanup = "BEGIN; SET LOCAL billkart.user_id='" + str(actor) + "';"
            for table in tables:
                cleanup += f"DELETE FROM identity.{table} WHERE shop_id='{shop.id}';"
            cleanup += f"DELETE FROM identity.shops WHERE id='{shop.id}';COMMIT;"
            await asyncio.to_thread(
                subprocess.run,
                [
                    "docker",
                    "compose",
                    "exec",
                    "-T",
                    "postgres",
                    "psql",
                    "-Xq",
                    "-v",
                    "ON_ERROR_STOP=1",
                    "-U",
                    "billkart",
                    "-d",
                    "billkart",
                ],
                input=cleanup,
                text=True,
                check=True,
            )


if __name__ == "__main__":
    asyncio.run(run())
