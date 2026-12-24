import base64
import json
import logging
from uuid import UUID

import httpx2
from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.security import HTTPBearer
from redis.exceptions import RedisError

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/v1")
bearer = HTTPBearer(auto_error=False)


async def verify(request: Request):
    credentials = await bearer(request)
    if not credentials:
        raise HTTPException(401, "Sign in required")

    def unavailable(reason: str, detail: str = "Identity provider unavailable"):
        if request.url.path in ("/v1/shops/kitchen", "/v1/shops/socket"):
            logger.warning("Kitchen authentication unavailable (%s)", reason)
        return HTTPException(503, detail)

    state = request.app.state
    config = state.settings
    if not config.supabase_url or not config.supabase_publishable_key:
        raise unavailable("configuration")
    try:
        bucket = f"auth:verify:{request.client.host if request.client else 'unknown'}"
        async with state.cache.pipeline(transaction=True) as pipe:
            counts = await pipe.incr(bucket).expire(bucket, 60, nx=True).execute()
        if counts[0] > 120:
            raise HTTPException(429, "Try again later")
    except RedisError:
        raise unavailable("rate limiter", "Rate limiter unavailable") from None
    token = credentials.credentials
    try:
        r = await state.http.get(
            config.supabase_url + "/auth/v1/user",
            headers={
                "apikey": config.supabase_publishable_key,
                "Authorization": "Bearer " + token,
            },
        )
    except httpx2.HTTPError as exc:
        raise unavailable(type(exc).__name__) from None
    if r.status_code >= 500 or r.status_code == 429:
        raise unavailable(f"upstream {r.status_code}")
    if r.status_code != 200:
        raise HTTPException(401, "Invalid session")
    # Only inspect the exact token authenticated online by Supabase above.
    try:
        user = r.json()
        claims = json.loads(base64.urlsafe_b64decode(token.split(".")[1] + "==="))
        if (
            claims["sub"] != user["id"]
            or claims["iss"] != config.supabase_url + "/auth/v1"
            or claims["aud"] != "authenticated"
            or not user.get("email_confirmed_at")
        ):
            raise ValueError()
        return UUID(user["id"]), user["email"], claims.get("aal")
    except (ValueError, KeyError, IndexError, TypeError):
        raise HTTPException(401, "Invalid identity") from None


@router.get("/me")
@router.get("/admin/me")
async def profile(request: Request, response: Response):
    response.headers["Cache-Control"] = "private, no-store"
    uid, email, aal = await verify(request)
    async with request.app.state.identity.acquire(timeout=3) as db, db.transaction():
        await db.execute("SELECT set_config('billkart.user_id',$1,true)", str(uid))
        if request.url.path == "/v1/admin/me":
            if aal != "aal2" or not await db.fetchval(
                "SELECT EXISTS(SELECT FROM identity.administrators WHERE user_id=$1)",
                uid,
            ):
                raise HTTPException(403, "Administrator with MFA required")
            return {"email": email}
        rows = await db.fetch(
            "SELECT shop_id,role FROM identity.memberships WHERE user_id=$1", uid
        )
        return {
            "id": str(uid),
            "email": email,
            "memberships": [dict(row) for row in rows],
            "mfa": aal == "aal2",
        }
