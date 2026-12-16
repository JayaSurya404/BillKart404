import json
from typing import Annotated, Literal
from uuid import UUID

import asyncpg
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StrictBool, model_validator
from shops import shop_context

router = APIRouter(prefix="/v1/shops/menu")


class Record(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    id: UUID
    revision: int = Field(strict=True, ge=0, le=2147483646)
    active: StrictBool


class ServiceWindow(BaseModel):
    model_config = ConfigDict(extra="forbid")
    days: list[Annotated[int, Field(strict=True, ge=0, le=6)]] = Field(
        min_length=1, max_length=7
    )
    opens: str = Field(pattern=r"^([01][0-9]|2[0-3]):[0-5][0-9]$")
    closes: str = Field(pattern=r"^([01][0-9]|2[0-3]):[0-5][0-9]$")

    @model_validator(mode="after")
    def valid_window(self):
        if self.opens == self.closes or len(set(self.days)) != len(self.days):
            raise ValueError(
                "Use distinct days and different opening and closing times"
            )
        return self


class Category(Record):
    schedule: list[ServiceWindow] = Field(default_factory=list, max_length=14)
    kind: Literal["category"]
    name: str = Field(min_length=1, max_length=60)


class Product(Record):
    kind: Literal["product"]
    category_id: UUID
    parent_id: UUID | None = None
    weight_grams: int | None = Field(default=None, strict=True, ge=1, le=1000000)
    name: str = Field(min_length=1, max_length=80)
    tamil: str = Field(max_length=120)
    price_paise: int = Field(strict=True, ge=1, le=99999999)
    available: StrictBool


class Modifier(Record):
    kind: Literal["modifier"]
    product_id: UUID
    name: str = Field(min_length=1, max_length=60)
    tamil: str = Field(max_length=120)
    price_paise: int = Field(strict=True, ge=0, le=9999999)
    available: StrictBool


async def require_owner(db, shop_id):
    if not await db.fetchval(
        "SELECT true FROM identity.memberships WHERE shop_id=$1 AND role='owner'",
        shop_id,
    ):
        raise HTTPException(403, "Shop owner required")


@router.get("")
async def menu(shop_id: UUID, ctx=shop_context):
    db = ctx[0]
    await require_owner(db, shop_id)
    # Read both lists in the same PostgreSQL snapshot.
    data = await db.fetchval(
        """SELECT json_build_object(
        'stock', COALESCE((SELECT json_object_agg(id,json_build_object('units',units,'revision',revision))
            FROM identity.stock WHERE shop_id=$1),'{}'),
        'checkout', (SELECT json_build_object('fee',fee,'percent',percent,'minimum',minimum,'cap',cap,'daily',daily,'revision',revision) FROM identity.checkout_rules WHERE shop_id=$1),
        'shop', (SELECT name FROM identity.shops WHERE id=$1),
        'code', (SELECT code FROM identity.public_menus WHERE shop_id=$1),
        'counters', COALESCE((SELECT json_agg(k ORDER BY lower(k.label)) FROM
          (SELECT code,label FROM identity.counter_links WHERE shop_id=$1) k),'[]'),
        'categories', COALESCE((SELECT json_agg(c ORDER BY lower(c.name)) FROM
          (SELECT id,name,active,revision,schedule FROM identity.categories WHERE shop_id=$1) c),'[]'),
        'modifiers', COALESCE((SELECT json_agg(m ORDER BY lower(m.name)) FROM
          (SELECT id,product_id,name,tamil,price_paise,available,active,revision
           FROM identity.modifiers WHERE shop_id=$1) m),'[]'),
        'products', COALESCE((SELECT json_agg(p ORDER BY lower(p.name)) FROM
          (SELECT id,category_id,parent_id,image_id,weight_grams,name,tamil,price_paise,available,active,revision
           FROM identity.products WHERE shop_id=$1) p),'[]'))""",
        shop_id,
    )
    return json.loads(data)


@router.post("")
async def save_menu(
    shop_id: UUID, entry: Category | Product | Modifier, ctx=shop_context
):
    db = ctx[0]
    await require_owner(db, shop_id)
    args = (shop_id, entry.id, entry.name, entry.active)
    if isinstance(entry, Category):
        args = (*args, json.dumps([slot.model_dump() for slot in entry.schedule]))
        insert = "INSERT INTO identity.categories(shop_id,id,name,active,schedule) VALUES($1,$2,$3,$4,$5)"
        update = """UPDATE identity.categories SET schedule=$5,name=$3,active=$4,revision=revision+1
                    WHERE shop_id=$1 AND id=$2 AND revision=$6"""
        if entry.revision and "schedule" not in entry.model_fields_set:
            update += " AND schedule='[]'::jsonb"
    elif isinstance(entry, Modifier):
        args = (
            *args,
            entry.product_id,
            entry.tamil,
            entry.price_paise,
            entry.available,
        )
        insert = """INSERT INTO identity.modifiers(shop_id,id,name,active,product_id,tamil,price_paise,available)
                    VALUES($1,$2,$3,$4,$5,$6,$7,$8)"""
        update = """UPDATE identity.modifiers SET name=$3,active=$4,tamil=$6,
                    price_paise=$7,available=$8,revision=revision+1
                    WHERE shop_id=$1 AND id=$2 AND product_id=$5 AND revision=$9"""
    else:
        args = (
            *args,
            entry.category_id,
            entry.tamil,
            entry.price_paise,
            entry.available,
            entry.parent_id,
            entry.weight_grams,
        )
        insert = """INSERT INTO identity.products(shop_id,id,name,active,category_id,tamil,price_paise,available,parent_id,weight_grams)
                    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)"""
        update = """UPDATE identity.products SET weight_grams=$10,name=$3,active=$4,category_id=$5,tamil=$6,
                    price_paise=$7,available=$8,revision=revision+1
                    WHERE shop_id=$1 AND id=$2 AND parent_id IS NOT DISTINCT FROM $9 AND revision=$11"""
        if entry.revision and "weight_grams" not in entry.model_fields_set:
            update += " AND weight_grams IS NULL"
    try:
        async with db.transaction():
            if entry.revision:
                rev = await db.fetchval(
                    update + " RETURNING revision", *args, entry.revision
                )
            else:
                rev = await db.fetchval(insert + " RETURNING revision", *args)
    except asyncpg.UniqueViolationError:
        raise HTTPException(409, "Duplicate name or ID") from None
    except asyncpg.ForeignKeyViolationError:
        raise HTTPException(422, "Unknown category or parent product") from None
    if not rev:
        raise HTTPException(409, "Reload to get the latest version")
    return {"id": entry.id, "revision": rev}
