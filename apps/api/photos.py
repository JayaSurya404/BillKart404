import asyncio
import hashlib
from io import BytesIO
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException, Request, Response
from menu import require_owner
from PIL import Image, ImageOps
from public_menu import limit
from redis.exceptions import RedisError
from shops import shop_context

router = APIRouter()
MAX_BYTES = 5 * 1024 * 1024
formats = {"image/jpeg": "JPEG", "image/png": "PNG", "image/webp": "WEBP"}
workers = asyncio.Semaphore(2)


def thumbnail(raw: bytes, mime: str) -> bytes:
    if len(raw) > MAX_BYTES:
        raise HTTPException(413, "File too large")
    if mime not in formats:
        raise HTTPException(415, "Use JPEG, PNG or WebP")
    try:
        with Image.open(BytesIO(raw), formats=[formats[mime]]) as source:
            if source.width * source.height > 16000000 or getattr(
                source, "is_animated", False
            ):
                raise HTTPException(422, "Use a static photo up to 16 megapixels")
            source.thumbnail((480, 480))
            photo = ImageOps.exif_transpose(source).convert("RGBA")
            photo.info.clear()
            output = BytesIO()
            photo.save(output, format="WEBP", quality=80)
    except (
        Image.DecompressionBombError,
        OSError,
        SyntaxError,
        ValueError,
        OverflowError,
    ) as exc:
        raise HTTPException(422, "Invalid photo") from exc
    if output.tell() > 131072:
        raise HTTPException(413, "Choose a smaller photo")
    return output.getvalue()


def render(data: bytes | None):
    if not data:
        raise HTTPException(404, "Photo unavailable")
    return Response(
        data,
        media_type="image/webp",
        headers={
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


async def save_photo(
    db, shop_id: UUID, product_id: UUID, revision: int, data: bytes | None
):
    await require_owner(db, shop_id)
    row = await db.fetchrow(
        """UPDATE identity.products SET thumbnail=$4,image_id=$5,revision=revision+1
      WHERE shop_id=$1 AND id=$2 AND revision=$3 RETURNING image_id,revision""",
        shop_id,
        product_id,
        revision,
        data,
        uuid4() if data else None,
    )
    if not row:
        raise HTTPException(409, "Reload the menu and retry")
    return dict(row)


@router.get("/v1/shops/photo")
async def owner_photo(shop_id: UUID, image_id: UUID, ctx=shop_context):
    db = ctx[0]
    await require_owner(db, shop_id)
    return render(
        await db.fetchval(
            "SELECT thumbnail FROM identity.products WHERE shop_id=$1 AND image_id=$2",
            shop_id,
            image_id,
        )
    )


@router.post("/v1/shops/photo")
async def change_photo(
    shop_id: UUID,
    product_id: UUID,
    revision: int,
    request: Request,
    remove: bool = False,
    ctx=shop_context,
):
    db = ctx[0]
    await require_owner(db, shop_id)
    if not 1 <= revision < 2147483647:
        raise HTTPException(422, "Invalid revision")
    try:
        await limit(request.app.state.cache, "photo-write:" + str(shop_id), 30)
    except RedisError:
        raise HTTPException(503, "Photo service unavailable") from None
    if remove:
        return await save_photo(db, shop_id, product_id, revision, None)
    mime = request.headers.get("content-type", "")
    if mime not in formats:
        raise HTTPException(415, "Unsupported format")
    raw = bytearray()
    async with asyncio.timeout(12):
        async for part in request.stream():
            if len(raw) + len(part) > MAX_BYTES:
                raise HTTPException(413, "File too large")
            raw.extend(part)
    async with workers:
        data = await asyncio.to_thread(thumbnail, bytes(raw), mime)
    return await save_photo(db, shop_id, product_id, revision, data)


@router.get("/v1/public/menu/{code}/photo/{image_id}")
async def guest_photo(code: UUID, image_id: UUID, request: Request):
    state = request.app.state
    host = request.client.host if request.client else "unknown"
    visitor = hashlib.sha256(
        (host + request.headers.get("x-menu-session", "")[:64]).encode()
    ).hexdigest()[:24]
    try:
        await limit(state.cache, "photo-visitor:" + visitor, 300)
        async with state.identity.acquire(timeout=3) as db:
            scope = await db.fetchval("SELECT identity.menu_scope($1)", code)
        if not scope:
            raise HTTPException(404, "Photo unavailable")
        await limit(state.cache, "photo-menu:" + str(scope), 12000)
        async with state.identity.acquire(timeout=3) as db:
            return render(
                await db.fetchval("SELECT identity.menu_photo($1,$2)", code, image_id)
            )
    except (TimeoutError, RedisError, OSError):
        raise HTTPException(503, "Photo service unavailable") from None
