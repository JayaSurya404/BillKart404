import asyncio
import hashlib
import json
import logging
import secrets
from collections import defaultdict
from typing import Literal
from uuid import UUID

import asyncpg
from fastapi import (
    APIRouter,
    HTTPException,
    Request,
    Response,
    WebSocket,
    WebSocketDisconnect,
)
from public_menu import limit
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


async def board(
    db,
    shop_id: UUID,
    action: Action | None = None,
    pages: tuple[int, int, int] = (0, 0, 0),
):
    if not all(0 <= page <= 999999 for page in pages):
        raise HTTPException(422, "Invalid kitchen page")
    data = await db.fetchval(
        "SELECT identity.kitchen_page($1,$2,$3,$4,$5,$6)",
        shop_id,
        action.reference if action else None,
        action.stage if action else None,
        *pages,
    )
    if not data:
        raise HTTPException(403, "Shop access required")
    result = json.loads(data)
    if result.get("conflict"):
        raise HTTPException(409, "Reload the queue")
    return result


@router.get("/v1/shops/kitchen")
async def kitchen(
    shop_id: UUID, paid: int = 0, preparing: int = 0, ready: int = 0, ctx=shop_context
):
    return await board(ctx[0], shop_id, pages=(paid, preparing, ready))


@router.post("/v1/shops/kitchen")
async def advance(shop_id: UUID, body: Action, ctx=shop_context):
    return await board(ctx[0], shop_id, body)


@router.post("/v1/shops/socket")
async def socket_ticket(
    shop_id: UUID, request: Request, response: Response, ctx=shop_context
):
    response.headers["Cache-Control"] = "no-store"
    db = ctx[0]
    uid = await db.fetchval(
        """SELECT user_id FROM identity.memberships WHERE shop_id=$1
      AND role IN ('owner','manager','cashier','kitchen')""",
        shop_id,
    )
    if not uid:
        raise HTTPException(403, "Shop access required")
    try:
        cache = request.app.state.cache
        await limit(cache, f"socket:{shop_id}:{uid}", 30)
        return await issue(cache, f"{shop_id}:{uid}")
    except (RedisError, TimeoutError, OSError):
        raise HTTPException(503, "Live updates unavailable") from None


async def issue(cache, claim):
    ticket = secrets.token_urlsafe(32)
    await cache.set("socket:" + ticket, claim, ex=30)
    return {"ticket": ticket}


class Watch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    attempt: UUID


@router.post("/v1/public/menu/{code}/watch")
async def watch(code: UUID, body: Watch, request: Request, response: Response):
    response.headers["Cache-Control"] = "no-store"
    session = request.headers.get("x-menu-session", "")
    if len(session) != 36:
        raise HTTPException(403, "Browser session required")
    proof = hashlib.sha256((str(code) + session).encode()).digest()
    state = request.app.state
    try:
        await limit(state.cache, "watch:" + proof.hex(), 20)
        await limit(state.cache, "watch-menu:" + str(code), 600)
        async with state.identity.acquire(timeout=3) as db:
            room = await db.fetchval(
                "SELECT identity.guest_room($1,$2,$3)", code, body.attempt, proof
            )
        if not room:
            raise HTTPException(404, "No active order")
        return await issue(state.cache, "guest-" + room + ":guest")
    except (RedisError, TimeoutError, OSError):
        raise HTTPException(503, "Live updates unavailable") from None


async def deliver(db, cache):
    batch = await db.fetch("SELECT * FROM identity.live_batch()")
    if batch:
        async with cache.pipeline(transaction=False) as pipe:
            rooms = {str(r["shop_id"]) for r in batch}
            rooms.update("guest-" + r["room"] for r in batch if r["room"])
            for room in rooms:
                pipe.publish(CHANNEL, room)
            await pipe.execute()
        await db.execute("SELECT identity.mark_signals($1)", [r["id"] for r in batch])
    return len(batch)


async def distribute(state):
    # Only opaque shop signals cross Redis. A crash before acknowledgement can repeat a signal.
    while True:
        try:
            async with state.identity.acquire(timeout=2) as db, db.transaction():
                batch = await deliver(db, state.cache)
            await asyncio.sleep(0.1 if batch else 0.7)
        except (
            RedisError,
            TimeoutError,
            OSError,
            asyncpg.PostgresError,
            asyncpg.InterfaceError,
        ):
            logger.warning("Kitchen signal delivery delayed")
            await asyncio.sleep(4)


async def listen(state):
    while True:
        try:
            async with state.cache.pubsub() as pub:
                await pub.subscribe(CHANNEL)
                while True:
                    msg = await pub.get_message(timeout=0.5)
                    if msg and msg["type"] == "subscribe":
                        # Events published while disconnected are not replayed by Redis.
                        # Wake existing rooms after the subscription is acknowledged.
                        for listeners in state.listeners.values():
                            for signal in listeners:
                                signal.set()
                    elif msg and msg["type"] == "message":
                        for signal in state.listeners.get(msg["data"].decode(), ()):
                            signal.set()
        except (RedisError, TimeoutError, OSError, UnicodeError):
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
    if ws.headers.get("origin") != ws.app.state.settings.web_origin:
        await ws.close(code=1008)
        return
    await ws.accept()
    state = ws.app.state
    signal = asyncio.Event()
    shop = ""
    try:
        frame = await asyncio.wait_for(ws.receive(), 5)
        if frame["type"] == "websocket.disconnect":
            return
        ticket = frame.get("text") or ""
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
                    refresh = await asyncio.wait_for(signal.wait(), 15)
                except TimeoutError:
                    refresh = False
                signal.clear()
                if uid == "guest":
                    await ws.send_text("refresh" if refresh else "ping")
                    await asyncio.sleep(0.35)
                    continue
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
                await ws.send_text("refresh" if refresh else "ping")
                await asyncio.sleep(0.35)
    except (RedisError, TimeoutError, asyncpg.PostgresError, asyncpg.InterfaceError):
        await ws.close(code=1012)
    except (WebSocketDisconnect, OSError):
        pass
    finally:
        if shop:
            state.listeners[shop].discard(signal)
            if not state.listeners[shop]:
                del state.listeners[shop]
