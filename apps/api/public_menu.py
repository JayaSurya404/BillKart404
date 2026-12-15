import hashlib
import json
from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request, Response
from menu import require_owner
from pydantic import BaseModel, StrictBool
from redis.exceptions import RedisError
from shops import Shop, scheduled, shop_context

router = APIRouter()


class Sharing(BaseModel):
    enabled: StrictBool


@router.post("/v1/shops/qr")
async def share(shop_id: UUID, body: Sharing, ctx=shop_context):
    db, _, cipher = ctx
    await require_owner(db, shop_id)
    await db.execute(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,0))", str(shop_id)
    )
    if not body.enabled:
        await db.execute("DELETE FROM identity.public_menus WHERE shop_id=$1", shop_id)
        return {"code": None}
    data = await db.fetchval(
        "SELECT sealed FROM identity.settings WHERE shop_id=$1", shop_id
    )
    if not data:
        raise HTTPException(409, "Complete the shop profile first")
    profile = Shop.model_validate_json(
        cipher.decrypt(data[:12], data[12:], shop_id.bytes)
    )
    code = await db.fetchval(
        """INSERT INTO identity.public_menus(shop_id,hours) VALUES($1,$2::jsonb)
        ON CONFLICT(shop_id) DO UPDATE SET hours=excluded.hours RETURNING code""",
        shop_id,
        profile.hours(),
    )
    return {"code": code}


async def limit(cache, key: str, maximum: int):
    async with cache.pipeline(transaction=True) as pipe:
        counts = (
            await pipe.incr("public:v1:limit:" + key)
            .expire("public:v1:limit:" + key, 60, nx=True)
            .execute()
        )
    if counts[0] > maximum:
        raise HTTPException(429, "Try again later", headers={"Retry-After": "60"})


async def read_menu(db, cache, code: UUID):
    for _ in range(2):
        head = await db.fetchrow("SELECT * FROM identity.menu_head($1)", code)
        if not head:
            raise HTTPException(404, "Menu unavailable")
        key = f"public:v1:rows:{code}:{head['version']}"
        rows = await cache.get(key)
        if rows is None:
            rows = await db.fetchval(
                "SELECT identity.menu_rows($1,$2)", code, head["version"]
            )
            if rows is None:
                continue
            if len(rows.encode()) <= 262144:
                await cache.set(key, rows, ex=120)
        hours = json.loads(head["hours"])
        opened = scheduled(
            datetime.now(UTC), hours["days"], hours["opens"], hours["closes"]
        )
        return {
            "shop": head["title"],
            "status": "paused" if hours["paused"] else "open" if opened else "closed",
            "language": hours["language"],
            "items": json.loads(rows),
        }
    raise HTTPException(503, "Menu changing. Retry")


@router.get("/v1/public/menu/{code}")
async def public_menu(code: UUID, request: Request, response: Response):
    response.headers["Cache-Control"] = "no-store"
    cache = request.app.state.cache
    host = request.client.host if request.client else "unknown"
    ip = hashlib.sha256(host.encode()).hexdigest()[:24]
    session = request.headers.get("x-menu-session", "")[:64]
    visitor = hashlib.sha256((ip + session).encode()).hexdigest()[:24]
    try:
        await limit(cache, "ip:" + ip, 1200)
        await limit(cache, "visitor:" + visitor, 90)
        await limit(cache, "shop:" + str(code), 3000)
        async with request.app.state.identity.acquire(timeout=3) as db:
            return await read_menu(db, cache, code)
    except (TimeoutError, RedisError, OSError):
        raise HTTPException(503, "Menu temporarily unavailable") from None
