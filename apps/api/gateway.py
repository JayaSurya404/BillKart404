"""Razorpay test checkout. Browser and webhook signals only schedule provider reads."""

import asyncio
import hashlib
import hmac
import json
import logging
import re
from uuid import UUID

import asyncpg
import httpx2
from fastapi import APIRouter, HTTPException, Request, Response
from identity import verify
from public_menu import limit
from pydantic import BaseModel, ConfigDict, Field
from redis.exceptions import RedisError

router = APIRouter()
log = logging.getLogger(__name__)
BASE = "https://api.razorpay.com/v1/orders"
ORDER = r"order_[A-Za-z0-9]{1,64}"
PAY = r"pay_[A-Za-z0-9]{1,64}"


def enabled(cfg):
    return bool(
        cfg.razorpay_shop_id
        and re.fullmatch(r"rzp_test_[A-Za-z0-9]+", cfg.razorpay_key_id)
        and len(cfg.razorpay_key_secret.get_secret_value()) >= 16
        and len(cfg.razorpay_webhook_secret.get_secret_value()) >= 16
        and cfg.razorpay_key_secret != cfg.razorpay_webhook_secret
    )


def valid_signature(key, raw, signature):
    return bool(
        re.fullmatch("[0-9a-f]{64}", signature)
        and hmac.compare_digest(
            hmac.digest(key.get_secret_value().encode(), raw, "sha256").hex(), signature
        )
    )


def configured(request):
    state = request.app.state
    if not enabled(state.settings):
        raise HTTPException(503, "UPI test checkout unavailable")
    return state


async def provider(state, path="", payload=None):
    cfg = state.settings
    auth = (cfg.razorpay_key_id, cfg.razorpay_key_secret.get_secret_value())
    try:
        async with asyncio.timeout(4):
            if payload is None:
                response = await state.http.get(BASE + path, auth=auth)
            else:
                response = await state.http.post(BASE, json=payload, auth=auth)
            response.raise_for_status()
            data = response.json()
            if not isinstance(data, dict):
                raise HTTPException(503, "Invalid gateway response")
            return data
    except (httpx2.HTTPError, ValueError, TimeoutError):
        raise HTTPException(503, "Gateway verification delayed") from None


class Start(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reference: str = Field(pattern="^[A-F0-9]{10}$")
    attempt: UUID | None = None


async def start(request, body, response, code=None, actor=None):
    state = configured(request)
    cfg = state.settings
    response.headers["Cache-Control"] = "private, no-store"
    session = request.headers.get("x-menu-session", "")
    if code and (len(session) != 36 or not body.attempt):
        raise HTTPException(403, "Browser session required")
    proof = hashlib.sha256((str(code) + session).encode()).digest() if code else None
    who = hashlib.sha256((str(actor) + session).encode()).hexdigest()
    try:
        await limit(state.cache, "upi:" + who, 10)
        await limit(
            state.cache,
            "upi-ip:" + (request.client.host if request.client else "unknown"),
            120,
        )
        async with state.identity.acquire(timeout=3) as db, db.transaction():
            if actor:
                await db.execute(
                    "SELECT set_config('billkart.user_id',$1,true)", str(actor)
                )
            value = await db.fetchval(
                "SELECT identity.begin_upi($1,$2,$3,$4,$5)",
                cfg.razorpay_shop_id,
                body.reference,
                code,
                body.attempt,
                proof,
            )
            if not value:
                raise HTTPException(409, "Check current order status")
            await limit(state.cache, "upi-shop:" + str(cfg.razorpay_shop_id), 120)
    except (RedisError, TimeoutError, OSError):
        raise HTTPException(503, "Checkout temporarily unavailable") from None
    # Commit the reservation before crossing the network. Never replay an ambiguous POST.
    info = json.loads(value)
    order = info["order"]
    if info["create"]:
        payload = {
            "amount": info["amount"],
            "currency": "INR",
            "receipt": info["receipt"],
        }
        data = await provider(state, payload=payload)
        order = data.get("id")
        if (
            not isinstance(order, str)
            or not re.fullmatch(ORDER, order)
            or data.get("status") != "created"
            or data.get("entity") != "order"
            or any(data.get(k) != v for k, v in payload.items())
        ):
            raise HTTPException(503, "Gateway order requires review")
        if not await state.gateway.fetchval(
            "SELECT identity.bind_upi($1,$2,$3,$4)",
            cfg.razorpay_shop_id,
            UUID(info["receipt"]),
            order,
            info["amount"],
        ):
            raise HTTPException(409, "Check order status")
    if not order:
        raise HTTPException(409, "Creation pending")
    return {"key": cfg.razorpay_key_id, "amount": info["amount"], "order_id": order}


@router.post("/v1/public/menu/{code}/upi")
async def guest_start(code: UUID, body: Start, request: Request, response: Response):
    return await start(request, body, response, code=code)


@router.post("/v1/shops/upi")
async def staff_start(shop_id: UUID, body: Start, request: Request, response: Response):
    if configured(request).settings.razorpay_shop_id != shop_id:
        raise HTTPException(404, "Shop unavailable")
    actor, _, _ = await verify(request)
    return await start(request, body, response, actor=actor)


async def wake(state, order, event, raw):
    return await state.gateway.fetchval(
        "SELECT identity.wake_upi($1,$2,$3,$4)",
        state.settings.razorpay_shop_id,
        order,
        hashlib.sha256(event).digest(),
        hashlib.sha256(raw).digest(),
    )


class SwitchCash(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reference: str = Field(pattern="^[A-F0-9]{10}$")
    expected: int = Field(strict=True, ge=100, le=999999999999)
    tender: int = Field(strict=True, ge=100, le=999999999999)


async def collect_unused(state, shop, actor, body: SwitchCash):
    conflict = HTTPException(409, "Keep cash locked and check payment status")
    if (
        not enabled(state.settings)
        or shop != state.settings.razorpay_shop_id
        or body.tender < body.expected
    ):
        raise conflict
    args = (shop, body.reference, actor, body.expected)
    order = await state.gateway.fetchval(
        "SELECT identity.switch_candidate($1,$2,$3,$4)", *args
    )
    if not order or not re.fullmatch(ORDER, order):
        raise conflict
    # No database locks across provider requests. Check both resources, then
    # revalidate membership, binding and local events under the settlement lock.
    payments = await provider(state, "/" + order + "/payments")
    if (
        payments.get("entity") != "collection"
        or payments.get("items") != []
        or type(payments.get("count")) is not int
        or payments["count"] != 0
    ):
        raise conflict
    current = await provider(state, "/" + order)
    required = {
        "entity": "order",
        "id": order,
        "status": "created",
        "currency": "INR",
        "amount": body.expected,
        "amount_due": body.expected,
        "amount_paid": 0,
        "attempts": 0,
    }
    if any(
        type(current.get(k)) is not type(v) or current[k] != v
        for k, v in required.items()
    ):
        raise conflict
    raw = await state.gateway.fetchval(
        "SELECT identity.switch_cash($1,$2,$3,$4,$5,$6)", *args, order, body.tender
    )
    if not raw:
        raise conflict
    return json.loads(raw)


@router.post("/v1/shops/switch-cash")
async def switch_cash(
    shop_id: UUID, body: SwitchCash, request: Request, response: Response
):
    state = configured(request)
    actor, _, _ = await verify(request)
    response.headers["Cache-Control"] = "private, no-store"
    try:
        await limit(state.cache, f"switch:{shop_id}:{actor}", 6)
        await limit(state.cache, f"switch-shop:{shop_id}", 30)
        return await collect_unused(state, shop_id, actor, body)
    except (RedisError, TimeoutError, OSError, asyncpg.PostgresError):
        raise HTTPException(503, "Look up the order before collecting cash") from None


class Confirmation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    razorpay_order_id: str = Field(pattern="^" + ORDER + "$")
    razorpay_payment_id: str = Field(pattern="^" + PAY + "$")
    razorpay_signature: str = Field(pattern="^[0-9a-f]{64}$")


@router.post("/v1/gateway/confirm", status_code=202)
async def confirm(body: Confirmation, request: Request):
    state = configured(request)
    # Only a previously bound order can wake reconciliation.
    order = await state.gateway.fetchval(
        "SELECT identity.bound_upi($1,$2)",
        state.settings.razorpay_shop_id,
        body.razorpay_order_id,
    )
    raw = ((order or "") + "|" + body.razorpay_payment_id).encode()
    if not order or not valid_signature(
        state.settings.razorpay_key_secret, raw, body.razorpay_signature
    ):
        raise HTTPException(400, "Invalid confirmation")
    await wake(state, order, b"checkout:" + raw, raw)
    return {"checking": True}


@router.post("/v1/gateway/webhook")
async def webhook(request: Request):
    state = request.app.state
    if not state.settings.razorpay_webhook_secret.get_secret_value():
        raise HTTPException(503, "Webhook unavailable")
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > 262144:
            raise HTTPException(413, "Too large")
        raw.extend(chunk)
    if not valid_signature(
        state.settings.razorpay_webhook_secret,
        raw,
        request.headers.get("x-razorpay-signature", ""),
    ):
        raise HTTPException(400, "Invalid signature")
    configured(request)
    event = request.headers.get("x-razorpay-event-id", "")
    if not event or len(event) > 128:
        raise HTTPException(400, "Invalid event")
    try:
        data = json.loads(raw)
        if str(data["event"]).startswith("subscription."):
            sub = data["payload"]["subscription"]["entity"]["id"]
            if not re.fullmatch(r"sub_[A-Za-z0-9]{1,64}", sub):
                raise ValueError
            await state.gateway.execute(
                "SELECT identity.subscription_wake($1,$2,$3)",
                state.settings.razorpay_shop_id,
                sub,
                hashlib.sha256(event.encode()).digest(),
            )
            return {"accepted": True}
        if data["event"] not in {
            "payment.captured",
            "payment.failed",
            "payment.authorized",
            "order.paid",
        }:
            return {"accepted": True}
        order = data["payload"]["payment"]["entity"]["order_id"]
        if not re.fullmatch(ORDER, order):
            raise ValueError
    except (ValueError, TypeError, KeyError):
        raise HTTPException(400, "Invalid event") from None
    await wake(state, order, b"webhook:" + event.encode(), raw)
    return {"accepted": True}


async def inspect_order(state, job):
    order = job["provider_order"]
    if not order:
        return "review", None
    result = await provider(state, "/" + order + "/payments")
    items = result.get("items")
    if (
        not isinstance(items, list)
        or result.get("count") != len(items)
        or not all(isinstance(p, dict) for p in items)
    ):
        raise HTTPException(503, "Invalid collection")
    captured = [p for p in items if p.get("status") in {"captured", "refunded"}]
    if not captured:
        return (
            "failed"
            if items and all(p.get("status") == "failed" for p in items)
            else "attempted"
            if items
            else "pending"
        ), None
    p = captured[0]
    if (
        len(captured) != 1
        or p.get("entity") != "payment"
        or p.get("method") not in ("upi", "card")
        or not isinstance(p.get("id"), str)
        or not re.fullmatch(PAY, p["id"])
        or p.get("order_id") != order
        or p.get("currency") != "INR"
        or type(p.get("amount")) is not int
        or p["amount"] != job["amount"]
        or p.get("captured") is not True
    ):
        return "review", None
    if (
        p.get("status") == "refunded" or p.get("amount_refunded") != 0
    ) and not await state.gateway.fetchval(
        "SELECT identity.already_booked($1,$2,$3)",
        state.settings.razorpay_shop_id,
        order,
        p["id"],
    ):
        return "review", None
    return ("captured_card" if p["method"] == "card" else "captured"), p["id"]


async def reconcile(state):
    shop = state.settings.razorpay_shop_id
    while True:
        try:
            jobs = await state.gateway.fetch(
                "SELECT * FROM identity.claim_upi_v2($1)", shop
            )
            for job in jobs:
                try:
                    status, payment = await inspect_order(state, job)
                    await state.gateway.execute(
                        "SELECT identity.finish_upi_v2($1,$2,$3,$4,$5,$6,$7)",
                        shop,
                        job["receipt"],
                        job["provider_order"],
                        payment,
                        job["amount"],
                        status,
                        job["lease_id"],
                    )
                except HTTPException:
                    log.warning("Gateway verification delayed")
        except (asyncpg.PostgresError, asyncpg.InterfaceError, TimeoutError, OSError):
            log.warning("Gateway reconciliation delayed")
        await asyncio.sleep(2)
