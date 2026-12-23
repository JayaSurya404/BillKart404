"""Owner enrollment and reconciliation for the configured Razorpay test shop."""

import asyncio
import json
import logging
import re
import time
from typing import Literal
from uuid import UUID

import asyncpg
import httpx2
from crm import Strict, throttle
from fastapi import APIRouter, HTTPException, Request, Response
from finance import Unavailable, api, pages
from gateway import enabled
from identity import verify
from pydantic import Field
from shops import shop_context

router = APIRouter()
log = logging.getLogger(__name__)


class Manage(Strict):
    action: Literal["list", "retire"]
    id: UUID | None = None


class Publish(Strict):
    action: Literal["publish"]
    name: str = Field(pattern=r"^[a-zA-Z0-9][a-zA-Z0-9 .+-]{0,47}$")
    paise: int = Field(strict=True, ge=0, le=10000000)
    trial: int = Field(strict=True, ge=0, le=90)
    grace: int = Field(strict=True, ge=0, le=14)
    credits: int = Field(strict=True, ge=0, le=100000)
    profiles: bool = Field(strict=True)
    exports: bool = Field(strict=True)
    provider: str | None = Field(default=None, pattern=r"^plan_[A-Za-z0-9]{1,40}$")


class Enrollment(Strict):
    action: Literal["list", "trial", "subscribe", "cancel"]
    id: UUID | None = None


async def check_plan(state, key, paise):
    plan = await api(state, "plans/" + key)
    item = plan.get("item")
    if (
        plan.get("id") != key
        or plan.get("period") != "monthly"
        or plan.get("interval") != 1
        or not isinstance(item, dict)
        or item.get("currency") != "INR"
        or item.get("amount") != paise
    ):
        raise Unavailable


@router.post("/v1/shops/plans")
async def plans(body: Manage | Publish, request: Request, response: Response):
    response.headers["Cache-Control"] = "private, no-store"
    uid, _, aal = await verify(request)
    state = request.app.state
    async with state.identity.acquire(timeout=3) as db, db.transaction():
        await db.execute(
            "SELECT set_config('billkart.user_id',$1,true),set_config('billkart.aal',$2,true)",
            str(uid),
            aal or "",
        )
        if aal != "aal2" or not await db.fetchval(
            "SELECT EXISTS(SELECT FROM identity.administrators WHERE user_id=$1)", uid
        ):
            raise HTTPException(403, "Administrator with MFA required")
        await throttle(request, db, "plans", 20)
        if isinstance(body, Publish):
            if body.provider:
                try:
                    await check_plan(state, body.provider, body.paise)
                    await api(state, "subscriptions?count=1")
                except Unavailable:
                    raise HTTPException(
                        503, "Check sandbox access and plan price"
                    ) from None
            elif body.paise or not body.trial:
                raise HTTPException(422, "A free plan requires a trial")
        try:
            raw = await db.fetchval(
                "SELECT identity.plan_admin($1,$2)", body.action, body.model_dump_json()
            )
        except asyncpg.IntegrityConstraintViolationError:
            raise HTTPException(409, "Check plan settings") from None
        if not raw:
            raise HTTPException(409, "Refresh plans")
        return json.loads(raw)


@router.post("/v1/shops/subscription")
async def subscription(
    shop_id: UUID,
    body: Enrollment,
    request: Request,
    response: Response,
    ctx=shop_context,
):
    response.headers["Cache-Control"] = "private, no-store"
    db = ctx[0]
    state = request.app.state
    cfg = state.settings
    await throttle(request, db, "subscriptions", 30)
    sandbox = enabled(cfg) and cfg.razorpay_shop_id == shop_id
    if body.action == "subscribe" and not sandbox:
        raise HTTPException(503, "Sandbox unavailable")
    raw = await db.fetchval(
        "SELECT identity.subscription($1,$2,$3)", shop_id, body.action, body.id
    )
    if not raw:
        raise HTTPException(403, "Shop owner required")
    data = json.loads(raw)
    if data.get("conflict"):
        raise HTTPException(409, "Refresh subscription")
    key = data.pop("verify_plan", None)
    price = data.pop("verify_price", None)
    if body.action == "subscribe":
        # Fail the surrounding transaction before queuing when product access is absent.
        try:
            await check_plan(state, key, price)
            await api(state, "subscriptions?count=1")
        except Unavailable:
            raise HTTPException(503, "Sandbox subscription unavailable") from None
    data["sandbox"] = sandbox
    sub = data.pop("checkout_id", None)
    if sub and sandbox:
        try:
            obj = await api(state, "subscriptions/" + sub)
            link = obj.get("short_url")
            if (
                obj.get("id") == sub
                and obj.get("status") == "created"
                and obj.get("notes", {}).get("request") == data["id"]
                and isinstance(link, str)
                and re.fullmatch(
                    r"https://(?:rzp\.io|razorpay\.com)/[a-zA-Z0-9/_-]+",
                    link,
                )
            ):
                data["checkout"] = link
        except (Unavailable, AttributeError):
            data["delayed"] = True
    return data


async def post(state, path, body):
    cfg = state.settings
    if not enabled(cfg):
        raise Unavailable
    async with asyncio.timeout(6):
        response = await state.http.post(
            "https://api.razorpay.com/v1/subscriptions" + path,
            auth=(cfg.razorpay_key_id, cfg.razorpay_key_secret.get_secret_value()),
            json=body,
        )
        response.raise_for_status()
        return response.json()


def covered_periods(charges: list[dict], now: float) -> list[dict]:
    """Record prepaid renewals only when coverage is continuous from today."""
    covered = []
    through = now
    for charge in sorted(charges, key=lambda item: item["start"]):
        if charge["start"] > through:
            break
        if covered and charge["start"] < covered[-1]["end"]:
            raise Unavailable
        covered.append(charge)
        through = max(through, charge["end"])
    return covered


async def invoices(state, sub, paise):
    charges = []
    async for batch in pages(state, "invoices?subscription_id=" + sub):
        for row in batch:
            if row.get("status") != "paid":
                continue
            pid = row["payment_id"]
            start, end = row["billing_start"], row["billing_end"]
            if (
                row["subscription_id"] != sub
                or row["currency"] != "INR"
                or row["amount_paid"] != paise
                or not re.fullmatch(r"pay_[A-Za-z0-9]+", pid)
                or not re.fullmatch(r"inv_[A-Za-z0-9]+", row["id"])
                or not isinstance(start, int)
                or not isinstance(end, int)
                or not 0 < end - start <= 32 * 86400
            ):
                raise Unavailable
            pay = await api(state, "payments/" + pid)
            if (
                pay["id"] != pid
                or pay["invoice_id"] != row["id"]
                or pay["amount"] != paise
                or pay["currency"] != "INR"
            ):
                raise Unavailable
            if (
                pay["status"] == "captured"
                and pay["captured"] is True
                and pay["amount_refunded"] == 0
            ):
                charges.append(
                    {"invoice": row["id"], "payment": pid, "start": start, "end": end}
                )
    return covered_periods(charges, time.time())


async def synchronize(state, job):
    sub = job["provider"]
    if job["create"]:
        result = await post(
            state,
            "",
            {
                "plan_id": job["plan"],
                "quantity": 1,
                "total_count": 12,
                "customer_notify": False,
                "notes": {"request": job["id"]},
            },
        )
        sub = result["id"]
    if not sub:
        # An ambiguous create may already have succeeded. Never repeat that POST.
        matches = []
        async for batch in pages(state, "subscriptions"):
            matches.extend(
                x["id"]
                for x in batch
                if isinstance(x.get("notes"), dict)
                and x["notes"].get("request") == job["id"]
            )
        if len(matches) != 1:
            raise Unavailable
        sub = matches[0]
    if not re.fullmatch(r"sub_[A-Za-z0-9]{1,64}", sub):
        raise Unavailable
    path = "subscriptions/" + sub
    obj = await api(state, path)
    if (
        obj["id"] != sub
        or obj["plan_id"] != job["plan"]
        or obj["notes"]["request"] != job["id"]
        or obj["quantity"] != 1
        or obj["total_count"] != 12
    ):
        raise Unavailable
    status = obj["status"]
    if job["cancel"] and status not in ("cancelled", "expired", "completed"):
        await post(state, "/" + sub + "/cancel", {"cancel_at_cycle_end": False})
        raise Unavailable  # confirm independently on the next read
    charges = (
        await invoices(state, sub, job["paise"])
        if status in ("active", "pending", "completed")
        else []
    )
    return sub, status, charges


async def run_subscriptions(state):
    while True:
        try:
            raw = await state.gateway.fetchval(
                "SELECT identity.subscription_claim($1)",
                state.settings.razorpay_shop_id,
            )
            if raw:
                job = json.loads(raw)
                try:
                    sub, status, charges = await synchronize(state, job)
                except (
                    Unavailable,
                    TimeoutError,
                    httpx2.HTTPError,
                    ValueError,
                    KeyError,
                    TypeError,
                    AttributeError,
                ):
                    sub = status = None
                    charges = []
                    log.warning("Subscription verification deferred")
                await state.gateway.execute(
                    "SELECT identity.subscription_result($1,$2,$3,$4)",
                    UUID(job["lease"]),
                    sub,
                    status,
                    json.dumps(charges),
                )
        except (asyncpg.PostgresError, asyncpg.InterfaceError, OSError, TimeoutError):
            log.warning("Subscription worker delayed")
        await asyncio.sleep(5)
