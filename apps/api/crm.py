"""Voluntary receipt history. A phone is never an identity or a verified destination."""

import asyncio
import hashlib
import json
import logging
import re
import secrets
from typing import Literal
from uuid import UUID

import asyncpg
from fastapi import APIRouter, HTTPException, Request, Response
from public_menu import limit
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    SecretStr,
    TypeAdapter,
    ValidationError,
)
from redis.exceptions import RedisError
from shops import shop_context

router = APIRouter()
log = logging.getLogger(__name__)


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)


class Visit(Strict):
    action: Literal["visit"]
    code: UUID
    attempt: UUID
    consent: Literal["visits-v1"]


class Mine(Strict):
    action: Literal["mine"]
    offset: int = Field(strict=True, ge=0, le=1000000, default=0)


class Preference(Strict):
    action: Literal["erase", "remove_phone", "opt_out", "access", "grievance"]
    profile: UUID
    revision: int = Field(strict=True, gt=0, le=2147483647)


class Contact(Strict):
    action: Literal["phone"]
    profile: UUID
    revision: int = Field(strict=True, gt=0, le=2147483647)
    phone: SecretStr
    consent: Literal["visits-v1"]


class Offers(Strict):
    action: Literal["opt_in"]
    profile: UUID
    revision: int = Field(strict=True, gt=0, le=2147483647)
    consent: Literal["visits-v1"]


class Dashboard(Strict):
    action: Literal["list", "export", "review", "resolve"]
    case: UUID | None = None
    segment: Literal["all", "first", "repeat", "recent"] = "all"
    case_offset: int = Field(strict=True, ge=0, le=1000000, default=0)
    offset: int = Field(strict=True, ge=0, le=1000000, default=0)


class VerifyOffers(Strict):
    action: Literal["verify_offers"]
    profile: UUID
    revision: int = Field(strict=True, gt=0, le=2147483647)
    consent: Literal["wa-offers-v1"]


privacy_input = TypeAdapter(Visit | Mine | Preference | Contact | Offers | VerifyOffers)


def normalize(value: str) -> str:
    compact = re.sub(r"[ ()-]", "", value)
    found = re.fullmatch(r"(?:\+91|91|0)?([6-9][0-9]{9})", compact)
    if not found or len(value) > 32:
        raise HTTPException(422, "Check mobile format")
    return "+91" + found[1]


async def change(db, cipher, body, session) -> dict:
    if isinstance(body, Visit):
        if len(session) != 36:
            raise HTTPException(403, "Use the original browser")
        proof = hashlib.sha256((str(body.code) + session).encode()).digest()
        ok = await db.fetchval(
            "SELECT identity.save_visit($1,$2,$3)", body.code, body.attempt, proof
        )
    elif isinstance(body, Preference) and body.action == "access":
        report = await db.fetchval(
            "SELECT identity.masked_report($1,$2)", body.profile, body.revision
        )
        if not report:
            raise HTTPException(409, "Refresh your saved visits.")
        return json.loads(report)
    elif isinstance(body, Mine):
        return json.loads(
            await db.fetchval("SELECT identity.my_privacy_page($1)", body.offset)
        )
    else:
        encrypted = tail = None
        if isinstance(body, Contact):
            number = normalize(body.phone.get_secret_value())
            nonce = secrets.token_bytes(12)
            encrypted = nonce + cipher.encrypt(
                nonce, number.encode(), b"crm-phone-v1" + body.profile.bytes
            )
            tail = number[-2:]
        ok = await db.fetchval(
            "SELECT identity.preference($1,$2,$3,$4,$5,$6)",
            body.profile,
            body.revision,
            body.action,
            encrypted,
            tail,
            isinstance(body, Offers),
        )
    if not ok:
        raise HTTPException(409, "Request unavailable. Reload your preferences.")
    return {"ok": True}


async def throttle(request, db, scope, maximum):
    actor = await db.fetchval("SELECT current_setting('billkart.user_id')")
    try:
        await limit(request.app.state.cache, "crm:" + scope + ":" + actor, maximum)
    except (RedisError, OSError, TimeoutError):
        raise HTTPException(503, "Privacy service unavailable") from None


@router.post("/v1/privacy")
async def privacy(request: Request, response: Response, ctx=shop_context):
    response.headers["Cache-Control"] = "private, no-store"
    await throttle(request, ctx[0], "self", 45)
    raw = await request.body()
    if len(raw) > 1024:
        raise HTTPException(413, "Request too large")
    try:
        body = privacy_input.validate_json(raw)
    except ValidationError:
        # Never reflect rejected phone input in framework validation detail.
        raise HTTPException(422, "Invalid request") from None
    if isinstance(body, VerifyOffers):
        from whatsapp import offer_request

        await throttle(request, ctx[0], "offer-verification", 4)
        return await offer_request(request.app.state.settings, ctx[0], ctx[2], body)
    return await change(ctx[0], ctx[2], body, request.headers.get("x-menu-session", ""))


@router.post("/v1/shops/crm")
async def crm(
    shop_id: UUID,
    body: Dashboard,
    request: Request,
    response: Response,
    ctx=shop_context,
):
    response.headers["Cache-Control"] = "private, no-store"
    await throttle(
        request,
        ctx[0],
        "export" if body.action == "export" else "owner",
        5 if body.action == "export" else 60,
    )
    if (body.action in ("review", "resolve")) != (body.case is not None):
        raise HTTPException(422, "Check case")
    raw = await ctx[0].fetchval(
        "SELECT identity.crm_v2($1,$2,$3,$4,$5,$6)",
        shop_id,
        body.action,
        body.case,
        body.offset,
        body.case_offset,
        body.segment,
    )
    if not raw:
        raise HTTPException(403, "Owner access required")
    data = json.loads(raw)
    if data.get("conflict"):
        raise HTTPException(409, "Refresh requests")
    return data


async def retention(state):
    while True:
        try:
            async with state.identity.acquire(timeout=3) as db:
                await db.execute("SELECT identity.purge_crm()")
                await db.execute("SELECT identity.purge_sponsors()")
                await db.execute("SELECT identity.purge_offers()")
        except (TimeoutError, OSError, asyncpg.PostgresError, asyncpg.InterfaceError):
            log.warning("Privacy retention delayed")
        await asyncio.sleep(600)
