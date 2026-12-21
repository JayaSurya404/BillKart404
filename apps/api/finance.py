"""Shop-scoped journal, cash returns and Razorpay Test Mode reconciliation."""

import asyncio
import json
import logging
import re
from datetime import datetime, timedelta, timezone
from typing import Literal
from uuid import UUID

import asyncpg
import httpx2
from fastapi import APIRouter, HTTPException, Request
from gateway import PAY, enabled
from public_menu import limit
from pydantic import BaseModel, ConfigDict, Field
from redis.exceptions import RedisError
from shops import shop_context

router = APIRouter(prefix="/v1/shops")
log = logging.getLogger(__name__)


class Refund(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reference: str = Field(pattern="^[A-F0-9]{10}$")
    request_id: UUID
    amount: int = Field(strict=True, ge=1, le=999999999999)
    balance: int = Field(strict=True, ge=1, le=999999999999)
    method: Literal["cash", "upi", "card"]
    reason: Literal["return", "duplicate", "service", "cancelled"]
    cash_returned: bool = Field(strict=True)


async def authorize(request, db, shop, action):
    actor = await db.fetchval(
        "SELECT user_id FROM identity.memberships WHERE shop_id=$1 AND role IN ('owner','accountant')",
        shop,
    )
    if not actor:
        raise HTTPException(403, "Finance access required")
    try:
        await limit(
            request.app.state.cache,
            f"finance:{shop}:{actor}:{action}",
            12 if action == "refund" else 60,
        )
    except (RedisError, TimeoutError, OSError):
        raise HTTPException(503, "Finance temporarily unavailable") from None


@router.get("/finance")
async def finance(shop_id: UUID, request: Request, offset: int = 0, ctx=shop_context):
    await authorize(request, ctx[0], shop_id, "report")
    if not 0 <= offset <= 2147483647:
        raise HTTPException(422, "Invalid page")
    raw = await ctx[0].fetchval(
        "SELECT identity.finance_report($1,$2)", shop_id, offset
    )
    if not raw:
        raise HTTPException(403, "Finance access required")
    cfg = request.app.state.settings
    return {
        **json.loads(raw),
        "sandbox": enabled(cfg) and cfg.razorpay_shop_id == shop_id,
    }


@router.post("/refund")
async def refund(shop_id: UUID, body: Refund, request: Request, ctx=shop_context):
    await authorize(request, ctx[0], shop_id, "refund")
    if body.cash_returned != (body.method == "cash") or body.amount > body.balance:
        raise HTTPException(422, "Check amount and tender")
    cfg = request.app.state.settings
    if body.method in ("upi", "card") and (
        not enabled(cfg) or shop_id != cfg.razorpay_shop_id
    ):
        raise HTTPException(409, "Test gateway unavailable")
    return await reserve(ctx[0], shop_id, body)


async def reserve(db, shop_id, body):
    status = await db.fetchval(
        "SELECT identity.reserve_refund($1,$2,$3,$4,$5,$6,$7)",
        shop_id,
        body.reference,
        body.request_id,
        body.amount,
        body.balance,
        body.reason,
        body.method,
    )
    if not status:
        raise HTTPException(403, "Owner and paid order required")
    if status == "conflict":
        raise HTTPException(409, "Refresh the order balance")
    return {"status": status}


class Unavailable(Exception):
    pass


async def api(state, path, body=None):
    cfg = state.settings
    if not enabled(cfg):
        raise Unavailable
    auth = (cfg.razorpay_key_id, cfg.razorpay_key_secret.get_secret_value())
    url = "https://api.razorpay.com/v1/" + path
    try:
        async with asyncio.timeout(5):
            if body is None:
                response = await state.http.get(url, auth=auth)
            else:
                response = await state.http.post(
                    url,
                    auth=auth,
                    json=body,
                    headers={"X-Refund-Idempotency": body["receipt"]},
                )
            response.raise_for_status()
            data = response.json()
            if not isinstance(data, dict):
                raise Unavailable
            return data
    except (httpx2.HTTPError, ValueError, TimeoutError):
        raise Unavailable from None


async def pages(state, path):
    sep = "&" if "?" in path else "?"
    for start in range(0, 1000, 100):
        result = await api(state, f"{path}{sep}count=100&skip={start}")
        entries = result.get("items")
        if (
            not isinstance(entries, list)
            or type(result.get("count")) is not int
            or len(entries) > 100
            or result.get("count") != len(entries)
            or not all(isinstance(row, dict) for row in entries)
        ):
            raise Unavailable
        yield entries
        if len(entries) < 100:
            return
    raise Unavailable


def money(n):
    return type(n) is int and 0 <= n <= 999999999999


async def check_refund(state, j, already):
    pid = j["payment"]
    key = j["request"]
    rid = j["refund"]
    status = j["status"]
    if rid:
        result = await api(state, f"refunds/{rid}")
    else:
        result = None
        async for rows in pages(state, f"payments/{pid}/refunds"):
            matches = [r for r in rows if r.get("receipt") == key]
            if matches:
                result = matches[0]
                break
        if not result:
            if (
                already != j["expected"]
                or not j["recent"]
                or status != "queued"
                or j["attempts"] > 3
            ):
                return rid, "review", "refund_unconfirmed"
            result = await api(
                state,
                f"payments/{pid}/refund",
                {"amount": j["amount"], "speed": "normal", "receipt": key},
            )
    if (
        result.get("entity") != "refund"
        or result.get("payment_id") != pid
        or result.get("currency") != "INR"
        or result.get("amount") != j["amount"]
        or result.get("receipt") != key
        or not re.fullmatch("rfnd_[A-Za-z0-9]+", str(result.get("id")))
        or (rid and result["id"] != rid)
        or result.get("status") not in {"processed", "pending", "failed"}
    ):
        return rid, "review", "refund_unconfirmed"
    return result["id"], result["status"], None


async def reconcile_one(state, j):
    pid = j["payment"]
    rid, status = j["refund"], j["status"]
    fee = tax = already = issue = None
    try:
        if not re.fullmatch(PAY, pid):
            raise Unavailable
        p = await api(state, "payments/" + pid)
        if (
            p.get("id") != pid
            or p.get("order_id") != j["order"]
            or p.get("method") != j["method"]
            or p.get("amount") != j["total"]
            or p.get("currency") != "INR"
            or p.get("status") not in {"captured", "refunded"}
            or p.get("captured") is not True
            or not all(money(p.get(k)) for k in ("amount_refunded", "fee", "tax"))
            or p["tax"] > p["fee"]
            or j["review"]
        ):
            issue = "payment_mismatch"
        else:
            already, fee, tax = p["amount_refunded"], p["fee"], p["tax"]
            if j["request"]:
                rid, status, issue = await check_refund(state, j, already)
                if status == "processed" and already == j["expected"]:
                    # Payment reporting can lag the processed refund. Schedule an independent recheck.
                    issue = "refund_syncing"
    except Unavailable:
        issue = "provider_unavailable"
    await state.gateway.execute(
        "SELECT identity.finance_finish($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
        state.settings.razorpay_shop_id,
        j["reference"],
        UUID(j["lease"]),
        fee,
        tax,
        already,
        issue,
        UUID(j["request"]) if j["request"] else None,
        rid,
        status,
    )


def valid_settlement(row):
    kind = row.get("type")
    entity = row.get("entity_id")
    payment = row.get("payment_id")
    batch = row.get("settlement_id")
    stamp = row.get("settled_at")
    return (
        row.get("currency") == "INR"
        and all(money(row.get(k)) for k in ("amount", "credit", "debit", "fee"))
        and isinstance(entity, str)
        and bool(re.fullmatch(r"[A-Za-z0-9_]{1,100}", entity))
        and (kind != "payment" or bool(re.fullmatch(PAY, entity)))
        and (kind != "refund" or bool(re.fullmatch(r"rfnd_[A-Za-z0-9]+", entity)))
        and (
            kind == "payment"
            and payment is None
            or isinstance(payment, str)
            and bool(re.fullmatch(PAY, payment))
        )
        and (
            batch is None
            or isinstance(batch, str)
            and bool(re.fullmatch(r"[A-Za-z0-9_]{1,100}", batch))
        )
        and (stamp is None or type(stamp) is int and 0 < stamp < 253402300800)
        and type(row.get("settled")) is bool
        and type(row.get("on_hold")) is bool
    )


async def settlements(state):
    shop = state.settings.razorpay_shop_id
    today = datetime.now(timezone(timedelta(hours=5, minutes=30))).date()
    problem = None
    lines = []
    seen = set()
    try:
        for day in [today.replace(day=1) - timedelta(days=1), today]:
            path = f"settlements/recon/combined?year={day.year}&month={day.month:02d}"
            async for rows in pages(state, path):
                for row in rows:
                    if row.get("type") not in (
                        "payment",
                        "refund",
                        "transfer",
                        "reversal",
                    ):
                        continue
                    if not valid_settlement(row):
                        problem = "report_incomplete"
                        continue
                    key = (row["type"], row["entity_id"])
                    if key in seen:
                        problem = "report_incomplete"
                        continue
                    seen.add(key)
                    lines.append(
                        {
                            "entity": row["entity_id"],
                            "kind": row["type"],
                            "payment": row.get("payment_id"),
                            "batch": row.get("settlement_id"),
                            "amount": row["amount"],
                            "credit": row["credit"],
                            "debit": row["debit"],
                            "fee": row["fee"],
                            "settled": row["settled"],
                            "stamp": row.get("settled_at"),
                            "hold": row.get("on_hold"),
                        }
                    )
    except Unavailable:
        problem = "settlement_unavailable"
    await state.gateway.execute(
        "SELECT identity.payout_sync($1,$2,$3)",
        shop,
        json.dumps([] if problem else lines),
        problem,
    )


async def run_finance(state):
    next_sync = 0
    while True:
        try:
            jobs = await state.gateway.fetch(
                "SELECT identity.finance_claim($1)", state.settings.razorpay_shop_id
            )
            for row in jobs:
                await reconcile_one(state, json.loads(row[0]))
            now = asyncio.get_running_loop().time()
            if now >= next_sync:
                next_sync = now + 900
                await settlements(state)
        except (
            asyncpg.PostgresError,
            asyncpg.InterfaceError,
            TimeoutError,
            OSError,
            ValueError,
            TypeError,
        ):
            log.warning("Finance reconciliation delayed")
        await asyncio.sleep(3)
