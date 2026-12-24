"""Owner-only local retail and service register. No gateway calls."""

import hashlib
import json
import secrets
from datetime import date, datetime, timedelta, timezone
from typing import Literal
from uuid import UUID

import asyncpg
from fastapi import APIRouter, HTTPException, Request
from menu import require_owner
from public_menu import limit
from pydantic import BaseModel, ConfigDict, Field
from redis.exceptions import RedisError
from shops import Shop, shop_context

router = APIRouter(prefix="/v1/shops")
IST = timezone(timedelta(hours=5, minutes=30))


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Setup(Input):
    action: Literal["setup"]
    id: UUID
    revision: int = Field(ge=0, strict=True)
    sku: str = Field(pattern="^[A-Za-z0-9._-]{0,32}$")
    barcode: str = Field(pattern="^[0-9]{0,32}$")
    hsn: str = Field(pattern="^([0-9]{4}|[0-9]{6}|[0-9]{8})?$")
    rate: int | None = Field(ge=0, le=10000, strict=True)


class Adjust(Input):
    action: Literal["adjust"]
    id: UUID
    revision: int = Field(ge=0, strict=True)
    delta: int = Field(strict=True, ge=-999999, le=999999)
    reason: Literal["delivery", "damage", "count", "return"]


class Line(Input):
    id: UUID
    qty: int = Field(strict=True, ge=1, le=1000000)


class Sale(Input):
    action: Literal["sale"]
    request: UUID
    lines: list[Line] = Field(min_length=1, max_length=30)
    payment: Literal["cash", "external_upi", "external_card"]
    service: bool = Field(strict=True)
    confirm: str | None = Field(default=None, pattern="^[0-9a-f]{64}$")


class ReturnSelection(Input):
    original: str = Field(pattern="^[A-Z0-9/-]{1,16}$")
    lines: list[Line] | None = Field(default=None, min_length=1, max_length=30)


class CreditPreview(ReturnSelection):
    action: Literal["credit_preview"]


class Credit(ReturnSelection):
    action: Literal["credit"]
    request: UUID
    confirm: str | None = Field(default=None, pattern="^[0-9a-f]{64}$")
    reason: Literal["return", "error", "cancelled"]
    returned: Literal[True]


class Turn(Input):
    action: Literal["turn"]
    number: str
    revision: int = Field(ge=1, strict=True)
    stage: Literal["serving", "skipped", "done", "waiting"]


class Drawer(Input):
    action: Literal["drawer"]
    request: UUID
    day: date
    revision: int = Field(ge=0, strict=True)
    kind: Literal["float", "in", "out", "deposit", "count"]
    amount: int = Field(strict=True, ge=0, le=99999999999)
    expected: int = Field(strict=True)


PAGE_SIZE = 40


class Pages(Input):
    items: int = Field(default=0, strict=True, ge=0, le=999999)
    turns: int = Field(default=0, strict=True, ge=0, le=999999)
    docs: int = Field(default=0, strict=True, ge=0, le=999999)
    drawer: int = Field(default=0, strict=True, ge=0, le=999999)


class View(Input):
    pages: Pages = Field(default_factory=Pages)
    query: str = Field(default="", max_length=120, pattern=r"^[^\x00]*$")
    action: Literal["view"]
    day: date | None = Field(default=None, ge=date(2000, 1, 1), le=date(2199, 12, 31))
    number: str | None = Field(default=None, max_length=16)


def ensure(ok):
    if not ok:
        raise HTTPException(409, "Review the register and retry")


def rounded(n: int, d: int) -> int:
    return (2 * n + d) // (2 * d)


def fy(day: date) -> int:
    return day.year - int(day.month < 4)


def priced(row, qty, tax) -> dict:
    grams = row["weight_grams"]
    rate = row["rate"] if tax == "Regular" else 0
    ensure(row["available"] and row["active"] and rate is not None)
    ensure(tax == "Unregistered" or row["hsn"])
    gross = rounded(row["price_paise"] * qty, grams or 1)
    ensure(gross > 0)
    assert rate is not None
    gst = rounded(gross * rate, 10000 + rate)
    return {
        "id": str(row["id"]),
        "name": row["name"],
        "sku": row["sku"],
        "hsn": row["hsn"],
        "qty": qty,
        "grams": grams,
        "price": row["price_paise"],
        "rate": rate,
        "total": gross,
        "cgst": gst // 2,
        "sgst": gst - gst // 2,
        "base": gross - gst,
    }


def fingerprint(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).digest()


async def serial(db, s, series):
    return await db.fetchval(
        """INSERT INTO identity.bill_sequence AS b VALUES($1,$2,1)
    ON CONFLICT(shop_id,series) DO UPDATE SET n=b.n+1 RETURNING n""",
        s,
        series,
    )


async def catalog(db, s, ids=None, query="", page=0):
    rows = await db.fetch(
        """WITH listing AS (SELECT p.id,coalesce(parent.name||' · ','')||p.name AS name,
    p.price_paise,p.weight_grams,p.available,p.active AND c.active AND coalesce(parent.active AND parent.available,true) active,
    r.sku,r.barcode,r.hsn,r.rate,coalesce(r.revision,0) revision,coalesce(r.loose,0) loose,
    t.units,coalesce(t.revision,0) stock_rev FROM identity.products p
    JOIN identity.categories c ON c.id=p.category_id AND c.shop_id=p.shop_id
    LEFT JOIN identity.products parent ON parent.shop_id=p.shop_id AND parent.id=p.parent_id
    LEFT JOIN identity.retail r ON r.shop_id=p.shop_id AND r.id=p.id
    LEFT JOIN identity.stock t ON t.shop_id=p.shop_id AND t.id=p.id WHERE p.shop_id=$1
    AND ($2::uuid[] IS NULL OR p.id=ANY($2)))
    SELECT * FROM listing WHERE $3::text='' OR strpos(lower(name),lower($3))>0
      OR strpos(lower(sku),lower($3))>0 OR strpos(barcode,$3)>0
    ORDER BY coalesce(sku=upper($3) OR barcode=$3,false) DESC,name,id LIMIT $4 OFFSET $5""",
        s,
        ids,
        query,
        PAGE_SIZE + 1,
        page * PAGE_SIZE,
    )
    return {r["id"]: dict(r) for r in rows}


async def stock_change(db, s, row, delta, reason):
    v = (row["units"] or 0) + delta
    ensure(0 <= v <= 999999999)
    ensure(
        await db.fetchval(
            "SELECT identity.set_stock($1,$2,$3,$4)", s, row["id"], v, row["stock_rev"]
        )
    )
    await db.execute(
        "SELECT identity.billing_log($1,$2)", s, f"stock:{row['id']}:{delta}:{reason}"
    )


async def deduct(db, s, row, qty):
    if row["units"] is None:
        ensure(not row["loose"])
        return
    size = row["weight_grams"] or 1
    ensure(not row["loose"] or row["weight_grams"])
    packs = max(0, (qty - row["loose"] + size - 1) // size)
    left = row["loose"] + packs * size - qty
    if packs:
        await stock_change(db, s, row, -packs, "sale")
    if row["loose"] != left:
        await db.execute(
            """INSERT INTO identity.retail AS r(shop_id,id,loose) VALUES($1,$2,$3)
        ON CONFLICT(shop_id,id) DO UPDATE SET loose=excluded.loose,revision=r.revision+1""",
            s,
            row["id"],
            left,
        )


async def document(db, s, key, number):
    blob = await db.fetchval(
        "SELECT sealed FROM identity.bills WHERE shop_id=$1 AND number=$2", s, number
    )
    ensure(blob)
    await db.execute("SELECT identity.billing_log($1,$2)", s, "read:" + number)
    return json.loads(key.decrypt(blob[:12], blob[12:], s.bytes + number.encode()))


def portion(line, start, qty):
    # Round cumulative amounts, then subtract. Final slices absorb odd paise.
    def cumulative(n):
        gross = rounded(line["total"] * n, line["qty"])
        tax = rounded((line["cgst"] + line["sgst"]) * gross, line["total"])
        return {
            "total": gross,
            "base": gross - tax,
            "cgst": tax // 2,
            "sgst": tax - tax // 2,
        }

    end = start + qty
    ensure(0 <= start < end <= line["qty"])
    before, after = cumulative(start), cumulative(end)
    amounts = {k: after[k] - before[k] for k in before}
    ensure(
        amounts["total"] > 0 and (end == line["qty"] or after["total"] < line["total"])
    )
    return {**line, **amounts, "qty": qty}


async def credit_quote(db, s, key, body):
    doc = await document(db, s, key, body.original)
    ensure(not doc.get("original"))
    used = {}
    prior = 0
    for row in await db.fetch(
        "SELECT sealed,number,total FROM identity.bills WHERE shop_id=$1 AND original=$2",
        s,
        body.original,
    ):
        blob = row["sealed"]
        note = json.loads(
            key.decrypt(blob[:12], blob[12:], s.bytes + row["number"].encode())
        )
        prior += row["total"]
        for line in note["lines"]:
            ident = line["id"]
            used[ident] = used.get(ident, 0) + line["qty"]
    remaining = {l["id"]: l["qty"] - used.get(l["id"], 0) for l in doc["lines"]}
    ensure(all(x >= 0 for x in remaining.values()))
    selected = (
        {str(l.id): l.qty for l in body.lines}
        if body.lines
        else {k: v for k, v in remaining.items() if v}
    )
    ensure(selected and (not body.lines or len(selected) == len(body.lines)))
    ensure(all(q <= remaining.get(k, 0) for k, q in selected.items()))
    lines = [
        portion(l, used.get(l["id"], 0), selected[l["id"]])
        for l in doc["lines"]
        if l["id"] in selected
    ]
    total = sum(l["total"] for l in lines)
    full = prior + total == doc["total"]
    doc.update(
        original=body.original,
        original_date=doc["issued"],
        kind="Credit note",
        token=None,
        lines=lines,
        total=total,
        tax=sum(l["cgst"] + l["sgst"] for l in lines),
        prior_credit=prior,
        final_credit=full,
    )
    return doc


async def issue(db, s, key, body: Sale | Credit, now):
    payload = body.model_dump(mode="json")
    if isinstance(body, Credit) and body.lines is None and body.confirm is None:
        # Preserve request digests for pre-034 full returns.
        payload.pop("lines")
        payload.pop("confirm")
    digest = fingerprint(payload)
    old = await db.fetchrow(
        "SELECT number,digest FROM identity.bills WHERE shop_id=$1 AND request=$2",
        s,
        body.request,
    )
    if old:
        ensure(old["digest"] == digest)
        return await document(db, s, key, old["number"])
    original = None
    token = None
    if isinstance(body, Credit):
        original = body.original
        doc = await credit_quote(db, s, key, body)
        if body.confirm is None:
            ensure(body.lines is None and doc["prior_credit"] == 0)
        else:
            ensure(body.confirm == fingerprint(doc).hex())
        doc["reason"] = body.reason
        prefix = "CN"
        if doc["final_credit"]:
            await db.execute(
                "UPDATE identity.turns SET stage='cancelled',revision=revision+1 WHERE shop_id=$1 AND number=$2 AND stage NOT IN ('done','cancelled')",
                s,
                original,
            )
    else:
        ensure(len({x.id for x in body.lines}) == len(body.lines))
        blob = await db.fetchval(
            "SELECT sealed FROM identity.settings WHERE shop_id=$1", s
        )
        profile = Shop.model_validate_json(key.decrypt(blob[:12], blob[12:], s.bytes))
        await db.fetch(
            "SELECT id FROM identity.products WHERE shop_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR SHARE",
            s,
            [x.id for x in body.lines],
        )
        items = await catalog(db, s, [x.id for x in body.lines])
        ensure(all(x.id in items for x in body.lines))
        free = {
            r["product"]: r["free"]
            for r in await db.fetch(
                "SELECT * FROM identity.bill_available($1) WHERE product=ANY($2::uuid[])",
                s,
                [x.id for x in body.lines],
            )
        }
        for line in body.lines:
            item = items[line.id]
            if item["units"] is not None:
                ensure(
                    line.qty
                    <= free[line.id] * (item["weight_grams"] or 1) + item["loose"]
                )
            if item["loose"]:
                ensure(item["weight_grams"] and item["units"] is not None)
        lines = [priced(items[x.id], x.qty, profile.tax) for x in body.lines]
        total = sum(x["total"] for x in lines)
        ensure(total < 5000000)
        prefix, kind = {
            "Regular": ("TI", "Tax invoice"),
            "Unregistered": ("RC", "Sales receipt"),
            "Composition": ("BS", "Bill of supply"),
        }[profile.tax]
        doc = {
            "kind": kind,
            "seller": profile.model_dump(
                include={"name", "address", "pin", "gstin", "tax"}
            ),
            "lines": lines,
            "total": total,
            "tax": sum(x["cgst"] + x["sgst"] for x in lines),
            "payment": body.payment,
            "service": body.service,
        }
        check = fingerprint(doc).hex()
        if not body.confirm:
            return {**doc, "quote": check}
        ensure(body.confirm == check)
        for x in body.lines:
            await deduct(db, s, items[x.id], x.qty)
        if body.service:
            token = await serial(db, s, "Q" + now.date().isoformat())
    series = f"{prefix}/{fy(now.date())}/"
    number = f"{series}{await serial(db, s, series):07d}"
    doc.update(number=number, issued=now.isoformat(), token=token)
    nonce = secrets.token_bytes(12)
    sealed = nonce + key.encrypt(
        nonce, json.dumps(doc).encode(), s.bytes + number.encode()
    )
    await db.execute(
        """INSERT INTO identity.bills(shop_id,number,request,digest,issued,original,payment,total,tax,sealed,prior_credit)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)""",
        s,
        number,
        body.request,
        digest,
        now,
        original,
        doc["payment"],
        doc["total"],
        doc["tax"],
        sealed,
        doc.get("prior_credit", 0),
    )
    if token:
        await db.execute(
            "INSERT INTO identity.turns(shop_id,number,day,token) VALUES($1,$2,$3,$4)",
            s,
            number,
            now.date(),
            token,
        )
    await db.execute("SELECT identity.billing_log($1,$2)", s, "issue:" + number)
    return doc


async def register(s, body, ctx) -> dict:
    db, _, key = ctx
    await require_owner(db, s)
    await db.execute("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", str(s))
    await db.execute("SELECT pg_advisory_xact_lock(hashtextextended($1,51))", str(s))
    now = datetime.now(IST)
    if isinstance(body, CreditPreview):
        doc = await credit_quote(db, s, key, body)
        return {**doc, "quote": fingerprint(doc).hex()}
    if isinstance(body, (Sale, Credit)):
        return await issue(db, s, key, body, now)
    if isinstance(body, (View, Drawer)):
        if isinstance(body, View) and body.number:
            return await document(db, s, key, body.number)
        day = body.day or now.date()
        start = datetime.combine(day, datetime.min.time(), IST)
        end = start + timedelta(days=1)
        closing = json.loads(
            await db.fetchval("SELECT identity.order_closing($1,$2)", s, day)
        )
        sums = await db.fetch(
            """SELECT payment,count(*) AS n,
            coalesce(sum(total) FILTER (WHERE original IS NULL),0)::bigint AS gross,
            coalesce(sum(total) FILTER (WHERE original IS NOT NULL),0)::bigint AS credits,
            sum(CASE WHEN original IS NULL THEN tax ELSE -tax END)::bigint AS tax
            FROM identity.bills WHERE shop_id=$1 AND issued>=$2 AND issued<$3 GROUP BY payment""",
            s,
            start,
            end,
        )
        for row in sums:
            k = row["payment"]
            closing[k] = closing.get(k, 0) + row["gross"] - row["credits"]
        revision, net = await db.fetchrow(
            """SELECT count(*), coalesce(sum(CASE
            WHEN kind IN ('float','in') THEN amount WHEN kind='count' THEN 0 ELSE -amount END),0)::bigint
            FROM identity.drawer_entries WHERE shop_id=$1 AND day=$2""",
            s,
            day,
        )
        expected = closing.get("cash", 0) + net
        if isinstance(body, Drawer):
            previous = await db.fetchrow(
                """SELECT seq,kind,amount,expected FROM identity.drawer_entries
                WHERE shop_id=$1 AND day=$2 AND request=$3""",
                s,
                day,
                body.request,
            )
            if previous:
                ensure(
                    (
                        previous["seq"],
                        previous["kind"],
                        previous["amount"],
                        previous["expected"],
                    )
                    == (body.revision + 1, body.kind, body.amount, body.expected)
                )
                return {"ok": True}
            ensure(
                day == now.date()
                and body.revision == revision
                and body.expected == expected
            )
            ensure(body.amount > 0 or body.kind == "count")
            ensure(body.kind != "float" or not revision)
            ensure(body.kind not in ("out", "deposit") or body.amount <= expected)
            await db.execute(
                """INSERT INTO identity.drawer_entries(shop_id,request,day,seq,kind,amount,expected)
                VALUES($1,$2,$3,$4,$5,$6,$7)""",
                s,
                body.request,
                day,
                revision + 1,
                body.kind,
                body.amount,
                expected,
            )
            await db.execute(
                "SELECT identity.billing_log($1,$2)",
                s,
                f"drawer:{body.kind}:{body.request}",
            )
            return {"ok": True}
        open_count, serving = await db.fetchrow(
            """SELECT count(*),coalesce(bool_or(stage='serving'),false)
            FROM identity.turns WHERE shop_id=$1 AND stage NOT IN ('done','cancelled')""",
            s,
        )
        totals = {
            "turns": open_count,
            "docs": sum(r["n"] for r in sums),
            "drawer": revision,
        }
        pages = body.pages.model_dump()
        for name, total in totals.items():
            pages[name] = min(pages[name], max(0, total - 1) // PAGE_SIZE)
        docs = await db.fetch(
            """SELECT number,original,payment,total,tax FROM identity.bills
          WHERE shop_id=$1 AND issued>=$2 AND issued<$3 ORDER BY issued DESC,number DESC LIMIT $4 OFFSET $5""",
            s,
            start,
            end,
            PAGE_SIZE,
            pages["docs"] * PAGE_SIZE,
        )
        turns = await db.fetch(
            """SELECT number,token,stage,revision,day FROM identity.turns
          WHERE shop_id=$1 AND stage NOT IN ('done','cancelled') ORDER BY day,token,number LIMIT $2 OFFSET $3""",
            s,
            PAGE_SIZE,
            pages["turns"] * PAGE_SIZE,
        )
        history = await db.fetch(
            """SELECT request,seq,kind,recorded,amount,expected FROM identity.drawer_entries
            WHERE shop_id=$1 AND day=$2 ORDER BY seq DESC LIMIT $3 OFFSET $4""",
            s,
            day,
            PAGE_SIZE,
            pages["drawer"] * PAGE_SIZE,
        )
        latest = await db.fetchrow(
            """SELECT kind,amount,expected FROM identity.drawer_entries
            WHERE shop_id=$1 AND day=$2 ORDER BY seq DESC LIMIT 1""",
            s,
            day,
        )
        items = list(
            (await catalog(db, s, query=body.query, page=pages["items"])).values()
        )
        if not items and pages["items"]:
            pages["items"] = 0
            items = list((await catalog(db, s, query=body.query)).values())
        return {
            "pages": pages,
            "size": PAGE_SIZE,
            "totals": totals,
            "serving": serving,
            "query": body.query,
            "more_items": len(items) > PAGE_SIZE,
            "drawer": {
                "expected": expected,
                "today": day == now.date(),
                "latest": dict(latest) if latest else None,
                "entries": [dict(row) for row in history],
            },
            "items": items[:PAGE_SIZE],
            "day": day,
            "docs": [dict(d) for d in docs],
            "turns": [dict(t) for t in turns],
            "gross": sum(r["gross"] for r in sums),
            "credits": sum(r["credits"] for r in sums),
            "tax": sum(r["tax"] for r in sums),
            "closing": closing,
        }
    if isinstance(body, Setup):
        args = (
            s,
            body.id,
            body.sku.upper() or None,
            body.barcode or None,
            body.hsn or None,
            body.rate,
        )
        if body.revision:
            ok = await db.fetchval(
                """UPDATE identity.retail SET sku=$3,barcode=$4,hsn=$5,rate=$6,revision=revision+1
             WHERE shop_id=$1 AND id=$2 AND revision=$7 RETURNING true""",
                *args,
                body.revision,
            )
        else:
            ok = await db.fetchval(
                "INSERT INTO identity.retail(shop_id,id,sku,barcode,hsn,rate) VALUES($1,$2,$3,$4,$5,$6) RETURNING true",
                *args,
            )
        ensure(ok)
        detail = "setup:" + str(body.id)
    elif isinstance(body, Adjust):
        row = (await catalog(db, s, [body.id])).get(body.id)
        ensure(row and row["stock_rev"] == body.revision and body.delta)
        await stock_change(db, s, row, body.delta, body.reason)
        return {"ok": True}
    else:
        ensure(
            await db.fetchval(
                """UPDATE identity.turns SET stage=$3,revision=revision+1 WHERE shop_id=$1 AND number=$2 AND revision=$4 AND
          ((stage='waiting' AND $3 IN ('serving','skipped')) OR (stage='skipped' AND $3='waiting') OR
          (stage='serving' AND $3 IN ('done','skipped'))) RETURNING true""",
                s,
                body.number,
                body.stage,
                body.revision,
            )
        )
        detail = "turn:" + body.number + ":" + body.stage
    await db.execute("SELECT identity.billing_log($1,$2)", s, detail)
    return {"ok": True}


@router.post("/billing")
async def billing(
    shop_id: UUID,
    body: View | Drawer | Sale | Credit | CreditPreview | Adjust | Setup | Turn,
    request: Request,
    ctx=shop_context,
):
    await require_owner(ctx[0], shop_id)
    try:
        await limit(request.app.state.cache, "billing:" + str(shop_id), 120)
        return await register(shop_id, body, ctx)
    except asyncpg.IntegrityConstraintViolationError:
        raise HTTPException(409, "Conflict or duplicate entry") from None
    except (TimeoutError, RedisError, OSError):
        raise HTTPException(503, "Register unavailable") from None
