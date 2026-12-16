import asyncio
import json
import logging
import secrets
from collections import defaultdict
from typing import Literal
from uuid import UUID

import asyncpg
from fastapi import APIRouter, HTTPException, Request, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, ConfigDict, Field
from redis.exceptions import RedisError
from shops import shop_context

router = APIRouter()
CHANNEL = "kitchen:v1:updated"
logger = logging.getLogger(__name__)


class Action(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reference: str = Field(pattern="^[A-F0-9]{10}$")
    stage: Literal["preparing", "ready", "collected"]


async def board(db, shop_id: UUID, action: Action | None = None):
    data = await db.fetchval(
        "SELECT identity.kitchen($1,$2,$3)",
        shop_id,
        action.reference if action else None,
        action.stage if action else None,
    )
    if not data:
        raise HTTPException(403, "Shop access required")
    result = json.loads(data)
    if result.get("conflict"):
        raise HTTPException(409, "Reload the queue")
    return result


@router.get("/v1/shops/kitchen")
async def kitchen(shop_id: UUID, ctx=shop_context):
    return await board(ctx[0], shop_id)


@router.post("/v1/shops/kitchen")
async def advance(shop_id: UUID, body: Action, ctx=shop_context):
    return await board(ctx[0], shop_id, body)


@router.post("/v1/shops/socket")
async def socket_ticket(shop_id: UUID, request: Request, ctx=shop_context):
    db = ctx[0]
    uid = await db.fetchval(
        """SELECT user_id FROM identity.memberships WHERE shop_id=$1
      AND role IN ('owner','manager','cashier','kitchen')""",
        shop_id,
    )
    if not uid:
        raise HTTPException(403, "Shop access required")
    ticket = secrets.token_urlsafe(32)
    await request.app.state.cache.set("socket:" + ticket, f"{shop_id}:{uid}", ex=30)
    return {"ticket": ticket}


async def distribute(state):
    # Only opaque shop signals cross Redis. A crash before acknowledgement can repeat a signal.
    while True:
        try:
            async with state.identity.acquire(timeout=2) as db, db.transaction():
                batch = await db.fetch("SELECT * FROM identity.pending_signals()")
                if batch:
                    async with state.cache.pipeline(transaction=False) as pipe:
                        for shop in {str(r["shop_id"]) for r in batch}:
                            pipe.publish(CHANNEL, shop)
                        await pipe.execute()
                    await db.execute(
                        "SELECT identity.mark_signals($1)", [r["id"] for r in batch]
                    )
            await asyncio.sleep(0.1 if batch else 0.7)
        except (RedisError, OSError, asyncpg.PostgresError, asyncpg.InterfaceError):
            logger.warning("Kitchen signal delivery delayed")
            await asyncio.sleep(4)


async def listen(state):
    while True:
        try:
            async with state.cache.pubsub() as pub:
                await pub.subscribe(CHANNEL)
                while True:
                    msg = await pub.get_message(
                        ignore_subscribe_messages=True, timeout=0.5
                    )
                    if msg and msg["type"] == "message":
                        for signal in state.listeners.get(msg["data"].decode(), ()):
                            signal.set()
        except (RedisError, OSError, UnicodeError):
            logger.warning("Kitchen subscription reconnecting")
            await asyncio.sleep(4)


async def purge_pickups(state):
    while True:
        try:
            async with state.identity.acquire(timeout=3) as db:
                await db.execute("SELECT identity.purge_pickups()")
        except (TimeoutError, OSError, asyncpg.PostgresError, asyncpg.InterfaceError):
            logger.warning("Pickup cleanup delayed")
        await asyncio.sleep(60)


async def run_live(state):
    state.listeners = defaultdict(set)
    async with asyncio.TaskGroup() as group:
        group.create_task(purge_pickups(state))
        group.create_task(distribute(state))
        group.create_task(listen(state))


@router.websocket("/v1/live")
async def live(ws: WebSocket):
    if ws.headers.get("origin") != "http://127.0.0.1:3000":
        await ws.close(code=1008)
        return
    await ws.accept()
    state = ws.app.state
    signal = asyncio.Event()
    shop = ""
    try:
        ticket = await asyncio.wait_for(ws.receive_text(), 5)
        if len(ticket) != 43:
            await ws.close(code=1008)
            return
        claim = await state.cache.getdel("socket:" + ticket)
        if not claim:
            await ws.close(code=1008)
            return
        shop, uid = claim.decode().split(":")
        state.listeners[shop].add(signal)
        signal.set()
        async with asyncio.timeout(240):
            while True:
                try:
                    await asyncio.wait_for(signal.wait(), 15)
                except TimeoutError:
                    await ws.send_text("ping")
                    continue
                signal.clear()
                async with state.identity.acquire(timeout=3) as db, db.transaction():
                    await db.execute(
                        "SELECT set_config('billkart.user_id',$1,true)", uid
                    )
                    allowed = await db.fetchval(
                        """SELECT true FROM identity.memberships WHERE shop_id=$1
                    AND role IN ('owner','manager','cashier','kitchen')""",
                        UUID(shop),
                    )
                if not allowed:
                    await ws.close(code=1008)
                    return
                await ws.send_text("refresh")
                await asyncio.sleep(0.35)
    except (RedisError, TimeoutError):
        await ws.close(code=1012)
    except (WebSocketDisconnect, OSError):
        pass
    finally:
        if shop:
            state.listeners[shop].discard(signal)
            if not state.listeners[shop]:
                del state.listeners[shop]
