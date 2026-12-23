"""First-party, text-only placements. No billing or visitor profiles."""

import asyncio
import json
from datetime import datetime
from typing import Literal
from uuid import UUID, uuid5

import asyncpg
from crm import Strict, throttle
from fastapi import APIRouter, HTTPException, Request, Response
from identity import verify
from public_menu import limit
from pydantic import Field, model_validator
from redis.exceptions import RedisError

router = APIRouter()


class Creative(Strict):
    sponsor: str = Field(min_length=1, max_length=60)
    headline: str = Field(min_length=1, max_length=90)
    details: str = Field(min_length=1, max_length=280)
    category: str = Field(min_length=1, max_length=40)
    pin: str = Field(pattern=r"^[1-9][0-9]{5}$")
    starts: datetime
    ends: datetime

    @model_validator(mode="after")
    def valid(self):
        if not self.starts.tzinfo or not self.ends.tzinfo or self.ends <= self.starts:
            raise ValueError("Invalid schedule")
        for text in (self.sponsor, self.headline, self.details, self.category):
            if text.strip() != text or not text.isprintable() or not text:
                raise ValueError("Plain text required")
        return self


class Change(Strict):
    action: Literal["list", "create", "approve", "reject", "stop"]
    id: UUID | None = None
    creative: Creative | None = None
    offset: int = Field(default=0, strict=True, ge=0, le=1000000)

    @model_validator(mode="after")
    def valid(self):
        if (self.action == "list") != (self.id is None) or (
            self.action == "create"
        ) != (self.creative is not None):
            raise ValueError("Invalid sponsorship action")
        return self


@router.post("/v1/shops/sponsorships")
async def manage(body: Change, request: Request, response: Response):
    response.headers["Cache-Control"] = "private, no-store"
    uid, _, aal = await verify(request)
    if aal != "aal2":
        raise HTTPException(403, "Administrator with MFA required")
    async with request.app.state.identity.acquire(timeout=3) as db, db.transaction():
        await db.execute(
            "SELECT set_config('billkart.user_id',$1,true),set_config('billkart.aal',$2,true)",
            str(uid),
            aal,
        )
        await throttle(request, db, "sponsorships", 45)
        raw = await db.fetchval(
            "SELECT identity.manage_sponsors($1,$2,$3,$4)",
            body.action,
            body.id,
            body.creative.model_dump_json() if body.creative else None,
            body.offset,
        )
        if not raw:
            raise HTTPException(403, "Access denied")
        data = json.loads(raw)
        if data.get("conflict"):
            raise HTTPException(409, "Refresh before retrying")
        data["enabled"] = request.app.state.settings.local_sponsors
        return data


class Event(Strict):
    code: UUID
    visitor: UUID
    action: Literal["offer", "view", "click", "check"]
    id: UUID | None = None


@router.post("/v1/public/sponsor")
async def placement(body: Event, request: Request, response: Response):
    response.headers["Cache-Control"] = "private, no-store"
    state = request.app.state
    if not state.settings.local_sponsors:
        return None
    try:
        async with asyncio.timeout(1.5):
            await limit(state.cache, "sponsor-menu:" + str(body.code), 1200)
            async with state.sponsor_pool.acquire(timeout=0.25) as db:
                shop = await db.fetchval("SELECT identity.sponsor_scope($1)", body.code)
                if not shop:
                    return None
                key = uuid5(shop, str(body.visitor))
                await limit(state.cache, "sponsor:" + str(key), 30)
                raw = await db.fetchval(
                    "SELECT identity.placement($1,$2,$3,$4)",
                    body.code,
                    key,
                    body.action,
                    body.id,
                )
                return json.loads(raw) if raw else None
    except (
        TimeoutError,
        OSError,
        RedisError,
        asyncpg.PostgresError,
        asyncpg.InterfaceError,
    ):
        return None
