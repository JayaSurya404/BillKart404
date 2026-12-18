import hashlib
import json
import secrets
from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

import asyncpg
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import APIRouter, HTTPException, Request, Response
from menu import require_owner
from pydantic import BaseModel, ConfigDict, Field, StrictBool, model_validator
from redis.exceptions import RedisError
from shops import Shop, scheduled, shop_context

router = APIRouter()


class Sharing(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: StrictBool


class CounterChange(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    menu_code: UUID
    action: Literal["create", "replace", "revoke"]
    code: UUID | None = None
    label: str | None = Field(
        default=None, min_length=1, max_length=48, pattern=r"^[^\x00-\x1f\x7f]+$"
    )

    @model_validator(mode="after")
    def valid_change(self):
        if (self.action == "create") != (self.code is None) or (
            self.action == "revoke"
        ) != (self.label is None):
            raise ValueError("Invalid counter change")
        return self


@router.post("/v1/shops/counter-qr")
async def manage_counter(shop_id: UUID, body: CounterChange, ctx=shop_context):
    db = ctx[0]
    await require_owner(db, shop_id)
    await db.execute(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,0))", str(shop_id)
    )
    if not await db.fetchval(
        "SELECT true FROM identity.public_menus WHERE shop_id=$1 AND code=$2",
        shop_id,
        body.menu_code,
    ):
        raise HTTPException(409, "Menu link changed")
    try:
        async with db.transaction():
            if body.code:
                removed = await db.fetchval(
                    "DELETE FROM identity.counter_links WHERE shop_id=$1 AND code=$2 RETURNING true",
                    shop_id,
                    body.code,
                )
                if not removed:
                    raise HTTPException(409, "Counter changed")
            if body.label:
                await db.execute(
                    "INSERT INTO identity.counter_links(shop_id,label) VALUES($1,$2)",
                    shop_id,
                    body.label,
                )
            rows = await db.fetch(
                "SELECT code,label FROM identity.counter_links WHERE shop_id=$1 ORDER BY lower(label)",
                shop_id,
            )
            return {"counters": [dict(row) for row in rows]}
    except asyncpg.UniqueViolationError:
        raise HTTPException(409, "Counter name in use") from None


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
        head = await db.fetchrow(
            """SELECT *,floor(extract(epoch FROM statement_timestamp())/60)::bigint AS minute
          FROM identity.menu_head($1)""",
            code,
        )
        if not head:
            raise HTTPException(404, "Menu unavailable")
        key = f"public:v6:rows:{code}:{head['version']}:{head['minute']}"
        rows = await cache.get(key)
        if rows is None:
            rows = await db.fetchval(
                """SELECT identity.menu_items($1,$2,NULL)
                   WHERE floor(extract(epoch FROM statement_timestamp())/60)::bigint=$3""",
                code,
                head["version"],
                head["minute"],
            )
            if rows is None:
                continue
            if len(rows.encode()) <= 262144:
                await cache.set(key, rows, ex=120)
        items = json.loads(rows)
        unavailable = {
            str(row[0])
            for row in await db.fetch("SELECT identity.shortages($1,NULL)", code)
        }
        for item in items:
            if item["id"] in unavailable:
                item["available"] = False
        hours = json.loads(head["hours"])
        return {
            "shop": head["title"],
            "counter": hours["counter"],
            "status": shop_status(hours, datetime.now(UTC)),
            "language": hours["language"],
            "items": items,
        }
    raise HTTPException(503, "Menu changing. Retry")


def shop_status(hours, at):
    if hours["paused"]:
        return "paused"
    return (
        "open"
        if scheduled(at, hours["days"], hours["opens"], hours["closes"])
        else "closed"
    )


class Line(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: UUID
    weight_grams: int | None = Field(default=None, strict=True, ge=1, le=1000000)
    modifiers: list[UUID] = Field(default_factory=list, max_length=8)

    @model_validator(mode="after")
    def distinct_options(self):
        if len(set(self.modifiers)) != len(self.modifiers):
            raise ValueError("Duplicate modifier")
        self.modifiers.sort()
        return self

    quantity: int = Field(strict=True, ge=1, le=99)


class Rules(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    revision: int = Field(ge=0, le=2147483646)
    fee: int = Field(ge=0, le=999999)
    percent: int = Field(ge=0, le=100)
    minimum: int = Field(ge=0, le=99999999)
    cap: int = Field(ge=0, le=99999999)
    daily: int = Field(ge=0, le=100000)


@router.post("/v1/shops/checkout")
async def save_rules(shop_id: UUID, body: Rules, ctx=shop_context):
    db = ctx[0]
    await require_owner(db, shop_id)
    if body.percent and not (body.cap and body.daily):
        raise HTTPException(422, "Set offer limits")
    await db.execute(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,51))", str(shop_id)
    )
    args = (shop_id, body.fee, body.percent, body.minimum, body.cap, body.daily)
    if body.revision:
        rev = await db.fetchval(
            """UPDATE identity.checkout_rules SET fee=$2,percent=$3,minimum=$4,cap=$5,daily=$6,revision=revision+1
        WHERE shop_id=$1 AND revision=$7 RETURNING revision""",
            *args,
            body.revision,
        )
    else:
        rev = await db.fetchval(
            """INSERT INTO identity.checkout_rules(shop_id,fee,percent,minimum,cap,daily)
        VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING revision""",
            *args,
        )
    if not rev:
        raise HTTPException(409, "Reload checkout settings")
    return {"revision": rev}


class Cart(BaseModel):
    parcel: StrictBool = False
    model_config = ConfigDict(extra="forbid")
    lines: list[Line] = Field(min_length=1, max_length=40)

    @model_validator(mode="after")
    def unique(self):
        if len({(line.id, tuple(line.modifiers)) for line in self.lines}) != len(
            self.lines
        ):
            raise ValueError("Duplicate product")
        return self


async def quote(db, code: UUID, cart: Cart, at: datetime):
    ids = [line.id for line in cart.lines]
    row = await db.fetchrow(
        """SELECT hours,identity.menu_items($1,version,$2) AS products
        FROM identity.menu_head($1)""",
        code,
        ids,
    )
    if not row:
        raise HTTPException(404, "Menu unavailable")
    status = shop_status(json.loads(row["hours"]), at)
    products = {p["id"]: p for p in json.loads(row["products"]) if p["available"]}
    total = 0
    for line in cart.lines:
        product = products.get(str(line.id))
        if not product or product["weight_grams"] != line.weight_grams:
            return {"status": "unavailable", "total_paise": None}
        options = {m["id"]: m["price"] for m in product["modifiers"] if m["available"]}
        if any(str(mid) not in options for mid in line.modifiers):
            return {"status": "unavailable", "total_paise": None}
        total += (
            product["price"] + sum(options[str(mid)] for mid in line.modifiers)
        ) * line.quantity
    if status != "open":
        return {"status": status, "total_paise": None}
    if await db.fetchval(
        "SELECT identity.shortages($1,$2)",
        code,
        json.dumps(cart.model_dump(mode="json")["lines"]),
    ):
        return {"status": "unavailable", "total_paise": None}
    pricing = await db.fetchval(
        "SELECT identity.checkout_price($1,$2,$3,statement_timestamp())",
        code,
        total,
        cart.parcel,
    )
    if not pricing:
        raise HTTPException(404, "Menu unavailable")
    terms = json.loads(pricing)
    return {
        "status": "open",
        "subtotal": total,
        **terms,
        "total_paise": total + terms["fee"] - terms["saving"],
    }


@router.post("/v1/public/menu/{code}/quote")
async def check_cart(code: UUID, cart: Cart, request: Request, response: Response):
    return await serve(code, request, response, cart)


@router.get("/v1/public/menu/{code}")
async def public_menu(code: UUID, request: Request, response: Response):
    return await serve(code, request, response, None)


class CashLine(Line):
    price: int = Field(strict=True, ge=1, le=179999991)


class Submission(BaseModel):
    model_config = ConfigDict(extra="forbid")
    parcel: StrictBool = False
    fee: int = Field(default=0, strict=True, ge=0, le=999999)
    saving: int = Field(default=0, strict=True, ge=0, le=99999999)
    pickup: str | None = Field(
        default=None, min_length=1, max_length=30, pattern=r"^[^\x00-\x1f\x7f]+$"
    )
    consent: Literal["pickup-v1-en", "pickup-v1-ta"] | None = None
    forget: StrictBool = False
    attempt: UUID
    lines: list[CashLine] | None = Field(default=None, min_length=1, max_length=40)

    @model_validator(mode="after")
    def purpose(self):
        if (
            (self.pickup is None) != (self.consent is None)
            or (self.pickup is not None and (not self.pickup.strip() or not self.lines))
            or (self.forget and self.lines)
        ):
            raise ValueError("Pickup permission required")
        return self


class Counter(BaseModel):
    external: Literal["external_upi", "external_card"] | None = None
    expected: int | None = Field(default=None, strict=True, ge=1, le=999999999999)

    model_config = ConfigDict(extra="forbid")
    reference: str = Field(pattern="^[0-9A-F]{10}$")
    tender: int | None = Field(default=None, strict=True, ge=1, le=999999999999)


async def submit_cash(
    db, code: UUID, order: Submission, session: str = "", cipher: AESGCM | None = None
):
    proof = hashlib.sha256((str(code) + session).encode()).digest()
    sealed = None
    if order.pickup:
        scope = await db.fetchval("SELECT identity.menu_scope($1)", code)
        if not scope or not cipher:
            raise HTTPException(409, "Pickup unavailable")
        nonce = secrets.token_bytes(12)
        sealed = nonce + cipher.encrypt(
            nonce,
            order.pickup.strip().encode(),
            b"pickup-v1" + scope.bytes + order.attempt.bytes,
        )
    lines = order.model_dump(mode="json", exclude_defaults=True).get("lines")
    data = await db.fetchval(
        "SELECT identity.checkout_submit($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
        code,
        order.attempt,
        json.dumps(lines) if lines else None,
        order.parcel,
        order.fee,
        order.saving,
        proof,
        sealed,
        order.consent,
        order.forget,
    )
    if not data:
        raise HTTPException(409 if lines else 404, "Check the menu and retry")
    return json.loads(data)


@router.post("/v1/public/menu/{code}/cash")
async def cash_order(
    code: UUID, order: Submission, request: Request, response: Response
):
    return await serve(code, request, response, None, order)


class Stock(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: UUID
    units: int | None = Field(strict=True, ge=0, le=999999)
    revision: int = Field(strict=True, ge=0, le=2147483646)


@router.post("/v1/shops/stock")
async def stock(shop_id: UUID, body: Stock, ctx=shop_context):
    await require_owner(ctx[0], shop_id)
    rev = await ctx[0].fetchval(
        "SELECT identity.set_stock($1,$2,$3,$4)",
        shop_id,
        body.id,
        body.units,
        body.revision,
    )
    if not rev:
        raise HTTPException(409, "Reload stock and check active reservations")
    return {"revision": rev, "units": body.units}


class Cancellation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reference: str = Field(pattern="^[0-9A-F]{10}$")
    stage: Literal["pending", "paid"]
    reason: Literal["duplicate", "customer", "unavailable", "entry"]


def lifecycle_result(data):
    if not data:
        raise HTTPException(404, "Order unavailable")
    result = json.loads(data)
    if result.get("conflict"):
        raise HTTPException(409, "Refresh before trying again")
    return result


@router.post("/v1/shops/cancel")
async def cancel(shop_id: UUID, body: Cancellation, ctx=shop_context):
    return lifecycle_result(
        await ctx[0].fetchval(
            "SELECT identity.cancel_cash($1,$2,$3,$4)",
            shop_id,
            body.reference,
            body.stage,
            body.reason,
        )
    )


class Assisted(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: UUID | None = None
    order: Submission | None = None


@router.post("/v1/shops/assisted")
async def assisted(shop_id: UUID, body: Assisted, ctx=shop_context):
    order = body.order
    if order and (not body.code or order.pickup or order.forget):
        raise HTTPException(422, "Choose a menu and omit personal information")
    lines = (
        order.model_dump(mode="json", exclude_defaults=True).get("lines")
        if order
        else None
    )
    return lifecycle_result(
        await ctx[0].fetchval(
            "SELECT identity.assisted($1,$2,$3,$4,$5,$6,$7)",
            shop_id,
            body.code,
            order.attempt if order else None,
            json.dumps(lines) if lines else None,
            order.parcel if order else False,
            order.fee if order else 0,
            order.saving if order else 0,
        )
    )


@router.post("/v1/shops/counter")
async def counter(shop_id: UUID, body: Counter, ctx=shop_context):
    if body.external:
        if body.tender is not None or body.expected is None:
            raise HTTPException(422, "Confirm the exact external amount without cash")
        data = await ctx[0].fetchval(
            "SELECT identity.external_counter($1,$2,$3,$4)",
            shop_id,
            body.reference,
            body.external,
            body.expected,
        )
    else:
        if body.expected is not None:
            raise HTTPException(422, "External method required")
        data = await ctx[0].fetchval(
            "SELECT identity.cash_counter($1,$2,$3)",
            shop_id,
            body.reference,
            body.tender,
        )
    if not data:
        raise HTTPException(404, "Reference unavailable")
    result = json.loads(data)
    if "private_pickup" in result:
        blob = bytes.fromhex(result.pop("private_pickup"))
        attempt = UUID(result.pop("aad"))
        result["pickup"] = (
            ctx[2]
            .decrypt(blob[:12], blob[12:], b"pickup-v1" + shop_id.bytes + attempt.bytes)
            .decode()
        )
    if result.get("conflict"):
        raise HTTPException(409, "Check amount and reload order")
    return result


async def serve(
    code: UUID,
    request: Request,
    response: Response,
    cart: Cart | None,
    order: Submission | None = None,
):
    response.headers["Cache-Control"] = "no-store"
    cache = request.app.state.cache
    host = request.client.host if request.client else "unknown"
    ip = hashlib.sha256(host.encode()).hexdigest()[:24]
    session = request.headers.get("x-menu-session", "")[:64]
    visitor = hashlib.sha256((ip + session).encode()).hexdigest()[:24]
    try:
        await limit(cache, "ip:" + ip, 1200)
        await limit(cache, "visitor:" + visitor, 90)
        async with request.app.state.identity.acquire(timeout=3) as db:
            scope = await db.fetchval("SELECT identity.menu_scope($1)", code)
        if not scope and not order:
            raise HTTPException(404, "Menu unavailable")
        await limit(cache, "shop:" + str(scope or code), 3000)
        if order and order.lines:
            await limit(cache, "cash:" + visitor, 6)
            await limit(cache, "cash-shop:" + str(scope or code), 120)
        if cart:
            await limit(cache, "quote:" + visitor, 30)
            await limit(cache, "quote-shop:" + str(scope), 600)
        async with request.app.state.identity.acquire(timeout=3) as db:
            if order:
                if len(session) != 36:
                    raise HTTPException(403, "Browser session required")
                return await submit_cash(
                    db,
                    code,
                    order,
                    session,
                    AESGCM(
                        bytes.fromhex(
                            request.app.state.settings.shop_key.get_secret_value()
                        )
                    ),
                )
            if cart:
                return await quote(db, code, cart, datetime.now(UTC))
            from gateway import enabled

            menu = await read_menu(db, cache, code)
            cfg = request.app.state.settings
            return {**menu, "upi": enabled(cfg) and scope == cfg.razorpay_shop_id}
    except (TimeoutError, RedisError, OSError):
        raise HTTPException(503, "Menu temporarily unavailable") from None
