"""Opt-in order updates. Only one explicitly approved test destination may receive messages."""

import asyncio
import hashlib
import hmac
import json
import logging
import re
import secrets
import time
from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

import asyncpg
import httpx2
from crm import Strict, throttle
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import PlainTextResponse
from menu import require_owner
from public_menu import limit
from redis.exceptions import RedisError
from shops import shop_context

router = APIRouter()
log = logging.getLogger(__name__)
GRAPH = "https://graph.facebook.com/v26.0/"
BODIES = {
    "receipt": "Payment received at {{1}}. Receipt {{2}}, token {{3}}, total INR {{4}}. Reply STOP to stop order updates.",
    "ready": "Your order at {{1}} is ready. Show token {{2}} at pickup. Reply STOP to stop order updates.",
}
FAILURES = (
    OSError,
    TimeoutError,
    ValueError,
    TypeError,
    AttributeError,
    KeyError,
    IndexError,
    httpx2.HTTPError,
)


class Ticket(Strict):
    code: UUID
    attempt: UUID
    action: Literal["status", "request", "stop"]
    consent: Literal["order-updates-v1"] | None = None


def sender(cfg):
    return bool(
        cfg.environment == "local"
        and cfg.messaging_password.get_secret_value()
        and cfg.wa_shop_id
        and re.fullmatch(r"[1-9][0-9]{5,24}", cfg.wa_phone_id)
        and re.fullmatch(r"[1-9][0-9]{5,24}", cfg.wa_waba_id)
        and len(cfg.wa_app_secret.get_secret_value()) >= 24
        and len(cfg.wa_verify_token.get_secret_value()) >= 24
        and cfg.wa_app_secret != cfg.wa_verify_token
    )


def configured(cfg):
    return bool(
        sender(cfg)
        and re.fullmatch(r"[1-9][0-9]{7,14}", cfg.wa_sender)
        and len(cfg.wa_access_token.get_secret_value()) >= 32
        and all(re.fullmatch("[a-z0-9_]{1,128}", n) for n in names(cfg).values())
        and cfg.wa_ready_template != cfg.wa_receipt_template
    )


def names(cfg):
    return {"receipt": cfg.wa_receipt_template, "ready": cfg.wa_ready_template}


def available(state):
    cfg = state.settings
    return bool(
        configured(cfg)
        and cfg.wa_send_enabled
        and state.wa_verified_until > time.monotonic()
        and re.fullmatch(r"91[6-9][0-9]{9}", cfg.wa_test_recipient.get_secret_value())
    )


def auth(cfg):
    return {"Authorization": "Bearer " + cfg.wa_access_token.get_secret_value()}


async def verify_templates(state):
    cfg = state.settings

    async def query(edge, **params):
        res = await state.http.get(
            GRAPH + cfg.wa_waba_id + "/" + edge, params=params, headers=auth(cfg)
        )
        res.raise_for_status()
        return res.json()["data"]

    phones = await query(
        "phone_numbers",
        fields="id,display_phone_number,code_verification_status",
        limit=100,
    )
    if not any(
        p["id"] == cfg.wa_phone_id
        and re.sub(r"\D", "", p["display_phone_number"]) == cfg.wa_sender
        and p.get("code_verification_status") == "VERIFIED"
        for p in phones
    ):
        raise ValueError
    checks = {}
    for kind, name in names(cfg).items():
        rows = await query(
            "message_templates",
            name=name,
            fields="name,status,language,category,components",
        )
        checks[kind] = any(
            row["name"] == name
            and row["language"] == "en_US"
            and row["status"] == "APPROVED"
            and row["category"] == "UTILITY"
            and len(row["components"]) == 1
            and row["components"][0]["type"] == "BODY"
            and row["components"][0]["text"] == BODIES[kind]
            for row in rows
        )
    state.wa_templates = checks
    state.wa_verified_until = time.monotonic() + 300 if all(checks.values()) else 0


@router.post("/v1/shops/whatsapp")
async def activity(shop_id: UUID, request: Request, ctx=shop_context):
    db = ctx[0]
    await require_owner(db, shop_id)
    await throttle(request, db, "wa-log", 20)
    state = request.app.state
    cfg = state.settings
    bound = cfg.wa_shop_id == shop_id
    raw = await db.fetchval("SELECT identity.wa_activity($1)", shop_id)
    if not raw:
        raise HTTPException(403, "Owner required")
    return {
        "configured": bound and configured(cfg),
        "enabled": bound and available(state),
        "templates": [
            {
                "name": name,
                "body": BODIES[kind],
                "approved": bound and state.wa_templates.get(kind, False),
            }
            for kind, name in names(cfg).items()
        ]
        if bound
        else [],
        "rows": json.loads(raw),
    }


def digest(value: str):
    return hashlib.sha256(value.encode()).digest()


@router.post("/v1/whatsapp/order")
async def order(body: Ticket, request: Request, response: Response):
    response.headers["Cache-Control"] = "private, no-store"
    state = request.app.state
    cfg = state.settings
    session = request.headers.get("x-menu-session", "")
    if len(session) != 36 or not sender(cfg):
        return {"available": False}
    secret = digest(str(body.code) + session)
    try:
        await limit(state.cache, "wa-session:" + secret.hex(), 20)
        await limit(state.cache, "wa-order:" + str(body.attempt), 10)
        await limit(state.cache, "wa-shop:" + str(cfg.wa_shop_id), 600)
    except (RedisError, OSError, TimeoutError):
        raise HTTPException(503, "Updates unavailable") from None
    args = (cfg.wa_shop_id, cfg.wa_phone_id, body.code, body.attempt, secret)
    if body.action != "request":
        raw = await state.messaging.fetchval(
            "SELECT identity.wa_status($1,$2,$3,$4,$5,$6)", *args, body.action == "stop"
        )
        return {
            "available": bool(raw) and available(state),
            "order": json.loads(raw) if raw else None,
        }
    if not available(state) or not body.consent:
        raise HTTPException(409, "Updates unavailable")
    code = secrets.token_hex(16)
    if not await state.messaging.fetchval(
        "SELECT identity.wa_request($1,$2,$3,$4,$5,$6)", *args, digest(code)
    ):
        raise HTTPException(409, "Check original receipt")
    return {"available": True, "number": cfg.wa_sender, "message": "BILLKART " + code}


def key(cfg, purpose):
    return hmac.digest(
        bytes.fromhex(cfg.shop_key.get_secret_value()), purpose, "sha256"
    )


def phone_tag(cfg, number):
    return hmac.digest(key(cfg, b"wa-lookup"), number.encode(), "sha256")


def associated(cfg):
    return f"wa-v1:{cfg.wa_shop_id}:{cfg.wa_phone_id}".encode()


def offer_enabled(cfg):
    return bool(
        cfg.wa_offer_verification
        and sender(cfg)
        and re.fullmatch(r"[1-9][0-9]{7,14}", cfg.wa_sender)
        and re.fullmatch(r"91[6-9][0-9]{9}", cfg.wa_test_recipient.get_secret_value())
    )


async def offer_request(cfg, db, cipher, body):
    if not offer_enabled(cfg):
        raise HTTPException(409, "Offer verification unavailable")
    args = (cfg.wa_shop_id, body.profile, body.revision)
    sealed = await db.fetchval("SELECT identity.offer_phone($1,$2,$3)", *args)
    if not sealed:
        raise HTTPException(409, "Offer verification unavailable")
    try:
        number = cipher.decrypt(
            sealed[:12], sealed[12:], b"crm-phone-v1" + body.profile.bytes
        ).decode()
    except (InvalidTag, ValueError):
        raise HTTPException(409, "Offer verification unavailable") from None
    if not re.fullmatch(r"[+]91[6-9][0-9]{9}", number):
        raise HTTPException(409, "Offer verification unavailable")
    code = secrets.token_hex(16)
    if not await db.fetchval(
        "SELECT identity.offer_request($1,$2,$3,$4,$5,$6)",
        *args,
        cfg.wa_phone_id,
        phone_tag(cfg, number[1:]),
        digest(code),
    ):
        raise HTTPException(409, "Offer verification unavailable")
    return {"number": cfg.wa_sender, "message": "BILLKART OFFERS " + code}


async def incoming(state, msg):
    cfg = state.settings
    number = msg.get("from", "")
    if not re.fullmatch(r"[1-9][0-9]{7,14}", number):
        return
    text = msg.get("text", {}).get("body", "").strip().casefold()
    offer = re.fullmatch("billkart offers ([0-9a-f]{32})", text)
    if offer:
        if offer_enabled(cfg) and hmac.compare_digest(
            number, cfg.wa_test_recipient.get_secret_value()
        ):
            await state.messaging.fetchval(
                "SELECT identity.offer_confirm($1,$2,$3,$4,$5)",
                cfg.wa_shop_id,
                cfg.wa_phone_id,
                phone_tag(cfg, number),
                digest(offer[1]),
                datetime.fromtimestamp(int(msg["timestamp"]), UTC),
            )
        return
    code = re.fullmatch("billkart ([0-9a-f]{32})", text)
    nonce = cipher = None
    if code:
        if not available(state) or not hmac.compare_digest(
            number, cfg.wa_test_recipient.get_secret_value()
        ):
            return
        nonce = digest(code[1])
        iv = secrets.token_bytes(12)
        cipher = iv + AESGCM(key(cfg, b"wa-destination")).encrypt(
            iv, number.encode(), associated(cfg)
        )
    elif text not in ("stop", "unsubscribe", "stop all", "நிறுத்து", "நிறுத்தவும்"):
        return
    stamp = datetime.fromtimestamp(int(msg["timestamp"]), UTC)
    await state.messaging.fetchval(
        "SELECT identity.wa_consent($1,$2,$3,$4,$5,$6)",
        cfg.wa_shop_id,
        cfg.wa_phone_id,
        phone_tag(cfg, number),
        cipher,
        nonce,
        stamp,
    )


async def delivery(state, row):
    cfg = state.settings
    if row.get("status") not in ("sent", "delivered", "read", "failed"):
        return
    mid = row["id"]
    if not isinstance(mid, str) or not mid.startswith("wamid.") or len(mid) > 512:
        return
    tag = row.get("biz_opaque_callback_data")
    target = UUID(tag[3:]) if isinstance(tag, str) and tag.startswith("bk:") else None
    await state.messaging.execute(
        "SELECT identity.wa_result($1,$2,$3,$4,$5)",
        cfg.wa_shop_id,
        cfg.wa_phone_id,
        target,
        mid,
        row["status"],
    )


@router.get("/v1/whatsapp/webhook")
async def challenge(request: Request):
    cfg = request.app.state.settings
    q = request.query_params
    value = q.get("hub.challenge", "")
    if (
        not sender(cfg)
        or q.get("hub.mode") != "subscribe"
        or not re.fullmatch(r"[0-9]{1,128}", value)
        or not hmac.compare_digest(
            q.get("hub.verify_token", "").encode(),
            cfg.wa_verify_token.get_secret_value().encode(),
        )
    ):
        raise HTTPException(403, "Verification failed")
    return PlainTextResponse(value, headers={"Cache-Control": "no-store"})


@router.post("/v1/whatsapp/webhook")
async def webhook(request: Request):
    state = request.app.state
    cfg = state.settings
    if not sender(cfg):
        raise HTTPException(503, "Not configured")
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > 262144:
            raise HTTPException(413, "Too large")
        raw.extend(chunk)
    expected = (
        "sha256="
        + hmac.digest(
            cfg.wa_app_secret.get_secret_value().encode(), raw, "sha256"
        ).hex()
    )
    if not hmac.compare_digest(
        request.headers.get("x-hub-signature-256", "").encode(), expected.encode()
    ):
        raise HTTPException(403, "Invalid signature")
    try:
        payload = json.loads(raw)
        if payload["object"] != "whatsapp_business_account":
            raise ValueError
        for entry in payload["entry"]:
            if entry["id"] != cfg.wa_waba_id:
                continue
            for change in entry["changes"]:
                if change["field"] != "messages":
                    continue
                value = change["value"]
                if value["metadata"]["phone_number_id"] != cfg.wa_phone_id:
                    continue
                for msg in value.get("messages", []):
                    await incoming(state, msg)
                for row in value.get("statuses", []):
                    await delivery(state, row)
    except (TypeError, ValueError, AttributeError, KeyError, OverflowError):
        raise HTTPException(400, "Invalid payload") from None
    return {"accepted": True}


async def send(state, target, job):
    cfg = state.settings
    cipher = job["destination"]
    number = (
        AESGCM(key(cfg, b"wa-destination"))
        .decrypt(cipher[:12], cipher[12:], associated(cfg))
        .decode()
    )
    if (
        not available(state)
        or not hmac.compare_digest(number, cfg.wa_test_recipient.get_secret_value())
        or not hmac.compare_digest(job["recipient"], phone_tag(cfg, number))
    ):
        return "suppressed", None
    shop = " ".join(job["shop_name"].split())
    parts = [shop, job["token"]]
    kind = job["kind"]
    if kind == "receipt":
        rupees, paise = divmod(job["total"], 100)
        parts = [shop, job["ref"], job["token"], f"{rupees}.{paise:02d}"]
    body = {
        "messaging_product": "whatsapp",
        "to": number,
        "type": "template",
        "biz_opaque_callback_data": "bk:" + str(target),
        "template": {
            "name": names(cfg)[kind],
            "language": {"code": "en_US"},
            "components": [
                {
                    "type": "body",
                    "parameters": [{"type": "text", "text": v} for v in parts],
                }
            ],
        },
    }
    try:
        async with asyncio.timeout(6):
            res = await state.http.post(
                GRAPH + cfg.wa_phone_id + "/messages", headers=auth(cfg), json=body
            )
        if res.status_code == 429:
            return "waiting", None
        if 400 <= res.status_code < 500:
            return "failed", None
        if res.status_code != 200:
            return "unknown", None
        mid = res.json()["messages"][0]["id"]
        if isinstance(mid, str) and mid.startswith("wamid.") and len(mid) <= 512:
            return "accepted", mid
    except (httpx2.ConnectError, httpx2.ConnectTimeout, httpx2.PoolTimeout):
        return "waiting", None
    except FAILURES:
        pass
    return "unknown", None


async def process(state):
    cfg = state.settings
    args = (cfg.wa_shop_id, cfg.wa_phone_id)
    target = await state.messaging.fetchval("SELECT identity.wa_claim($1,$2)", *args)
    if not target:
        return False
    # The claim commits first. An interrupted POST is never blindly retried.
    async with state.messaging.acquire(timeout=3) as db, db.transaction():
        job = await db.fetchrow(
            "SELECT * FROM identity.wa_dispatch($1,$2,$3)", *args, target
        )
        outcome, mid = await send(state, target, job) if job else ("suppressed", None)
        await db.execute(
            "SELECT identity.wa_result($1,$2,$3,$4,$5)", *args, target, mid, outcome
        )
    return True


async def run_whatsapp(state):
    refresh = cleanup = 0
    while True:
        try:
            now = time.monotonic()
            if now >= cleanup:
                await state.messaging.execute("SELECT identity.wa_cleanup()")
                cleanup = now + 300
            if configured(state.settings) and now >= refresh:
                refresh = now + 180
                try:
                    await verify_templates(state)
                except FAILURES:
                    state.wa_templates = {}
                    state.wa_verified_until = 0
                    log.warning("WhatsApp sender verification unavailable")
            if available(state) and await process(state):
                await asyncio.sleep(0.25)
                continue
        except (
            asyncpg.PostgresError,
            asyncpg.InterfaceError,
            InvalidTag,
            ValueError,
            TimeoutError,
            OSError,
        ):
            log.warning("WhatsApp queue delayed")
        await asyncio.sleep(3)
