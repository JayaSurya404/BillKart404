import hashlib
import json
import re
import secrets
from datetime import UTC, datetime, timedelta, timezone
from typing import Annotated, Literal, Self
from uuid import UUID

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from identity import verify
from pydantic import BaseModel, ConfigDict, Field, model_validator

router = APIRouter(prefix="/v1/shops")
Clock = Annotated[str, Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")]
Role = Literal["manager", "kitchen", "cashier", "accountant"]


class Shop(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    id: UUID
    revision: int = Field(ge=0, le=2147483646)
    name: str = Field(min_length=1, max_length=80)
    address: str = Field(min_length=3, max_length=240)
    pin: str = Field(pattern=r"^[1-9][0-9]{5}$")
    phone: str = Field(pattern=r"^[6-9][0-9]{9}$")
    category: Literal[
        "Tea & coffee",
        "Tiffin",
        "Fast food",
        "Juice & ice cream",
        "Bakery",
        "Grocery",
        "Service",
        "Other",
    ]
    mode: Literal["Quick serve", "Retail", "Service"]
    language: Literal["English", "Tamil", "Both"]
    tax: Literal["Unregistered", "Regular", "Composition"]
    gstin: str = Field(max_length=15)
    days: set[int] = Field(min_length=1, max_length=7)
    opens: Clock
    closes: Clock
    reset: Clock
    paused: bool

    @model_validator(mode="after")
    def valid(self) -> Self:
        if self.opens == self.closes or not self.days <= set(range(7)):
            raise ValueError("Check business hours")
        if self.tax == "Unregistered":
            if self.gstin:
                raise ValueError("Remove GSTIN")
        elif not re.fullmatch(
            r"[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]", self.gstin
        ):
            raise ValueError("Check GSTIN format")
        return self

    def hours(self) -> str:
        return self.model_dump_json(
            include={"days", "opens", "closes", "paused", "language"}
        )

    def is_open(self, at: datetime) -> bool:
        return not self.paused and scheduled(at, self.days, self.opens, self.closes)


def scheduled(at: datetime, days, opens: str, closes: str) -> bool:
    local = at.astimezone(timezone(timedelta(hours=5, minutes=30)))
    clock = local.strftime("%H:%M")
    day = local.weekday()
    if opens < closes:
        return day in days and opens <= clock < closes
    return (day in days and clock >= opens) or (
        (day - 1) % 7 in days and clock < closes
    )


class Invite(BaseModel):
    id: UUID
    email: str = Field(max_length=254, pattern=r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
    role: Role


class Join(BaseModel):
    code: str = Field(pattern=r"^[a-f0-9]{32}$")


def digest(code: str, email: str) -> bytes:
    return hashlib.sha256((code + ":" + email.strip().lower()).encode()).digest()


async def context(request: Request, response: Response):
    response.headers["Cache-Control"] = "private, no-store"
    uid, email, _ = await verify(request)
    async with request.app.state.identity.acquire(timeout=3) as db, db.transaction():
        await db.execute("SELECT set_config('billkart.user_id',$1,true)", str(uid))
        yield (
            db,
            email,
            AESGCM(
                bytes.fromhex(request.app.state.settings.shop_key.get_secret_value())
            ),
        )


shop_context = Depends(context)


@router.get("")
async def shops(ctx=shop_context):
    db, _, cipher = ctx
    rows = await db.fetch("""SELECT s.id,s.name,m.role,m.access_id,p.sealed,p.revision,p.verification
        FROM identity.shops s JOIN identity.memberships m ON s.id=m.shop_id
        LEFT JOIN identity.settings p ON p.shop_id=s.id ORDER BY s.name,s.id""")
    result = []
    for row in rows:
        item = {"id": row["id"], "name": row["name"], "role": row["role"]}
        if row["role"] != "owner":
            item["staffRef"] = str(row["access_id"])[:8]
        data = row["sealed"]
        if data and row["role"] == "owner":
            shop = Shop.model_validate_json(
                cipher.decrypt(data[:12], data[12:], row["id"].bytes)
            )
            shop.revision = row["revision"]
            item.update(
                profile=shop,
                verification=row["verification"],
                open=shop.is_open(datetime.now(UTC)),
            )
        result.append(item)
    return result


@router.post("")
async def save(shop: Shop, ctx=shop_context):
    db, _, cipher = ctx
    await db.execute(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,0))", str(shop.id)
    )
    nonce = secrets.token_bytes(12)
    sealed = nonce + cipher.encrypt(
        nonce, shop.model_dump_json().encode(), shop.id.bytes
    )
    if not await db.fetchval(
        "SELECT identity.save_shop($1,$2,$3,$4)",
        shop.id,
        shop.name,
        sealed,
        shop.revision,
    ):
        raise HTTPException(409, "Reload and check ownership or version")
    await db.execute(
        "UPDATE identity.settings SET token_reset=$2::text::time WHERE shop_id=$1",
        shop.id,
        shop.reset,
    )
    await db.execute(
        "UPDATE identity.public_menus SET hours=$2::jsonb WHERE shop_id=$1",
        shop.id,
        shop.hours(),
    )
    return {"id": shop.id, "revision": shop.revision + 1}


@router.post("/invite")
async def invite(body: Invite, ctx=shop_context):
    db, email, _ = ctx
    code = secrets.token_hex(16)
    local, domain = body.email.lower().split("@")
    hint = local[:2] + "•••@" + domain[:1] + "•••"
    if email.lower() == body.email.lower() or not await db.fetchval(
        "SELECT identity.staff_invite($1,$2,$3,$4)",
        body.id,
        body.role,
        digest(code, body.email),
        hint,
    ):
        raise HTTPException(403, "Owner and separate staff account required")
    return {"code": code}


@router.post("/join")
async def join(body: Join, ctx=shop_context):
    db, email, _ = ctx
    if not await db.fetchval("SELECT identity.join_shop($1)", digest(body.code, email)):
        raise HTTPException(403, "Invalid invitation or existing membership")
    return {"joined": True}


class StaffQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: UUID
    action: Literal["list"]


class RemoveAccess(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: UUID
    action: Literal["revoke", "cancel"]
    access: UUID


@router.post("/staff")
async def staff_access(body: StaffQuery | RemoveAccess, ctx=shop_context):
    db = ctx[0]
    if isinstance(body, RemoveAccess) and not await db.fetchval(
        "SELECT identity.staff_remove($1,$2,$3)",
        body.id,
        body.access,
        body.action == "cancel",
    ):
        raise HTTPException(403, "Check ownership or refresh staff access")
    rows = await db.fetchval("SELECT identity.staff_list($1)", body.id)
    if rows is None:
        raise HTTPException(403, "Owner required")
    return json.loads(rows)
