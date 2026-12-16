import asyncio
from uuid import uuid4

import asyncpg
import pytest
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import HTTPException
from main import Settings
from menu import Category, Modifier, Product, menu, save_menu
from pydantic import ValidationError
from shops import Invite, Join, invite, join, save
from test_shops import profile


def dish(category_id):
    return Product(
        kind="product",
        id=uuid4(),
        category_id=category_id,
        name="Idli",
        tamil="இட்லி",
        revision=0,
        price_paise=2550,
        active=True,
        available=True,
    )


@pytest.mark.parametrize("bad", [0, -1, 100000000, 3.5, True, "500"])
def test_invalid_price(bad):
    with pytest.raises(ValidationError):
        Product.model_validate({**dish(uuid4()).model_dump(), "price_paise": bad})


@pytest.mark.parametrize("bad", [0, -1, 1.5, True, "250", 1000001])
def test_invalid_pack_weight(bad):
    with pytest.raises(ValidationError):
        Product.model_validate({**dish(uuid4()).model_dump(), "weight_grams": bad})


async def exercise_menu():
    settings = Settings()  # pyright: ignore[reportCallIssue] - environment
    db = await asyncpg.connect(
        host="127.0.0.1",
        port=settings.postgres_port,
        user="bk_identity",
        database="billkart",
        password=settings.identity_password.get_secret_value(),
    )
    tx = db.transaction()
    await tx.start()
    try:

        async def switch():
            await db.execute(
                "SELECT set_config('billkart.user_id',$1,true)", str(uuid4())
            )

        await switch()
        key = AESGCM(bytes.fromhex(settings.shop_key.get_secret_value()))
        ctx = (db, "owner@example.com", key)
        shop = profile()
        await save(shop, ctx)
        cat = Category(
            kind="category", id=uuid4(), name="Breakfast", revision=0, active=True
        )
        await save_menu(shop.id, cat, ctx)
        item = dish(cat.id)
        await save_menu(shop.id, item, ctx)
        assert (await menu(shop.id, ctx))["products"][0]["price_paise"] == 2550
        with pytest.raises(HTTPException) as dup:
            await save_menu(shop.id, dish(cat.id), ctx)
        assert dup.value.status_code == 409
        item.revision = 1
        item.price_paise = 3000
        item.available = False
        await save_menu(shop.id, item, ctx)
        with pytest.raises(HTTPException) as stale:
            await save_menu(shop.id, item, ctx)
        assert stale.value.status_code == 409
        cat.revision = 1
        cat.name = "Tiffin"
        cat.active = False
        await save_menu(shop.id, cat, ctx)
        result = await menu(shop.id, ctx)
        assert not result["categories"][0]["active"]
        assert not result["products"][0]["available"]
        assert result["products"][0]["price_paise"] == 3000
        variant = dish(cat.id)
        variant.parent_id = item.id
        variant.name = "Large"
        variant.weight_grams = 1250
        await save_menu(shop.id, variant, ctx)
        duplicate = variant.model_copy(update={"id": uuid4(), "name": "large"})
        with pytest.raises(HTTPException) as conflict:
            await save_menu(shop.id, duplicate, ctx)
        assert conflict.value.status_code == 409
        duplicate.parent_id = variant.id
        with pytest.raises(HTTPException) as nested:
            await save_menu(shop.id, duplicate, ctx)
        assert nested.value.status_code == 422
        moved = cat.model_copy(update={"id": uuid4(), "name": "Dinner", "revision": 0})
        await save_menu(shop.id, moved, ctx)
        item.revision = 2
        item.category_id = moved.id
        await save_menu(shop.id, item, ctx)
        rows = (await menu(shop.id, ctx))["products"]
        assert (
            next(p for p in rows if p["id"] == str(variant.id))["weight_grams"] == 1250
        )
        assert len(rows) == 2 and all(p["category_id"] == str(moved.id) for p in rows)
        staff = (db, "staff@example.com", key)
        token = Join(
            **await invite(Invite(id=shop.id, email=staff[1], role="cashier"), ctx)
        )
        await switch()
        other = profile()
        await save(other, staff)
        assert (await menu(other.id, staff))["products"] == []
        with pytest.raises(HTTPException) as cross:
            await save_menu(other.id, dish(cat.id), staff)
        assert cross.value.status_code == 422
        await save_menu(other.id, moved, staff)
        variant.category_id = moved.id
        with pytest.raises(HTTPException) as foreign:
            await save_menu(other.id, variant, staff)
        assert foreign.value.status_code == 422
        option = Modifier(
            kind="modifier",
            id=uuid4(),
            product_id=item.id,
            name="No salt",
            tamil="",
            price_paise=0,
            active=True,
            available=True,
            revision=0,
        )
        with pytest.raises(HTTPException) as foreign_option:
            await save_menu(other.id, option, staff)
        assert foreign_option.value.status_code == 422
        with pytest.raises(HTTPException) as denied:
            await save_menu(shop.id, option, staff)
        assert denied.value.status_code == 403
        with pytest.raises(HTTPException):
            await menu(shop.id, staff)
        await join(token, staff)
        with pytest.raises(HTTPException):
            await menu(shop.id, staff)
        item.revision = 2
        with pytest.raises(HTTPException):
            await save_menu(shop.id, item, staff)
        assert not await db.fetch("SELECT * FROM identity.products")
        assert not await db.fetch(
            "SELECT * FROM identity.categories WHERE shop_id=$1", shop.id
        )
        assert (
            await db.execute("UPDATE identity.products SET available=true")
            == "UPDATE 0"
        )
        with pytest.raises(asyncpg.InsufficientPrivilegeError):
            async with db.transaction():
                await db.execute(
                    "INSERT INTO identity.categories(shop_id,id,name,active) VALUES($1,$2,'Foreign',true)",
                    shop.id,
                    uuid4(),
                )
    finally:
        await tx.rollback()
        await db.close()


def test_catalogue_isolation():
    asyncio.run(exercise_menu())
