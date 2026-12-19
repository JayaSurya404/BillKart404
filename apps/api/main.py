import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from uuid import UUID

import asyncpg
import httpx2
from billing import router as billing_router
from campaigns import router as campaign_router
from crm import retention
from crm import router as crm_router
from fastapi import FastAPI, Response
from fastapi.responses import JSONResponse
from finance import router as finance_router
from finance import run_finance
from gateway import enabled, reconcile
from gateway import router as gateway_router
from identity import router
from kitchen import router as kitchen_router
from kitchen import run_live
from menu import router as menu_router
from operations import router as operations_router
from photos import router as photo_router
from public_menu import router as public_router
from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict
from redis.asyncio import Redis
from shops import router as shop_router
from sponsorships import router as sponsor_router
from subscriptions import router as subscription_router
from subscriptions import run_subscriptions


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "apps/api/.env"), extra="ignore"
    )
    local_sponsors: bool = False
    gateway_password: SecretStr
    razorpay_shop_id: UUID | None = None
    razorpay_key_id: str = ""
    razorpay_key_secret: SecretStr = SecretStr("")
    razorpay_webhook_secret: SecretStr = SecretStr("")
    postgres_password: SecretStr = Field(min_length=24)
    redis_password: SecretStr = Field(min_length=24)
    identity_password: SecretStr = Field(min_length=32)
    shop_key: SecretStr = Field(min_length=64, max_length=64)
    supabase_url: str | None = Field(
        default=None, pattern=r"^https://[a-z0-9]+\.supabase\.co$"
    )
    supabase_publishable_key: str | None = Field(
        default=None, pattern=r"^sb_publishable_[\w-]+$"
    )
    postgres_port: int = Field(55432, ge=1, le=65535)
    redis_port: int = Field(56379, ge=1, le=65535)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings = Settings()  # pyright: ignore[reportCallIssue] - loaded from the environment
    async with (
        asyncpg.create_pool(
            host="127.0.0.1",
            port=settings.postgres_port,
            database="billkart",
            user="billkart",
            password=settings.postgres_password.get_secret_value(),
            min_size=0,
            max_size=4,
            timeout=2,
            command_timeout=2,
        ) as pool,
        asyncpg.create_pool(
            host="127.0.0.1",
            port=settings.postgres_port,
            database="billkart",
            user="bk_identity",
            password=settings.identity_password.get_secret_value(),
            min_size=0,
            max_size=4,
            timeout=3,
            command_timeout=3,
        ) as identity,
        asyncpg.create_pool(
            host="127.0.0.1",
            port=settings.postgres_port,
            database="billkart",
            user="bk_identity",
            password=settings.identity_password.get_secret_value(),
            min_size=0,
            max_size=2,
            timeout=1,
            command_timeout=1,
        ) as sponsor_pool,
        asyncpg.create_pool(
            host="127.0.0.1",
            port=settings.postgres_port,
            database="billkart",
            user="bk_gateway",
            password=settings.gateway_password.get_secret_value(),
            min_size=0,
            max_size=3,
            timeout=3,
            command_timeout=3,
        ) as gateway,
        httpx2.AsyncClient(timeout=6, follow_redirects=False) as http,
        Redis(
            host="127.0.0.1",
            port=settings.redis_port,
            password=settings.redis_password.get_secret_value(),
            max_connections=12,
            socket_connect_timeout=1,
            socket_timeout=1,
        ) as cache,
    ):
        app.state.pool = pool
        app.state.sponsor_pool = sponsor_pool
        app.state.identity = identity
        app.state.http = http
        app.state.settings = settings
        app.state.cache = cache
        app.state.gateway = gateway
        workers = [
            asyncio.create_task(run_live(app.state)),
            asyncio.create_task(retention(app.state)),
        ]
        if enabled(settings):
            workers.append(asyncio.create_task(reconcile(app.state)))
            workers.append(asyncio.create_task(run_finance(app.state)))
            workers.append(asyncio.create_task(run_subscriptions(app.state)))
        try:
            yield
        finally:
            for worker in workers:
                worker.cancel()
            await asyncio.gather(*workers, return_exceptions=True)


app = FastAPI(title="BillKart development API", lifespan=lifespan)


@app.exception_handler(asyncpg.CheckViolationError)
async def sale_conflict(request, exc):
    if exc.constraint_name != "shop_suspended":
        raise exc
    return JSONResponse(
        {"detail": "Shop suspended"},
        status_code=409,
        headers={"Cache-Control": "no-store"},
    )


app.include_router(sponsor_router)
app.include_router(operations_router)
app.include_router(router)
app.include_router(crm_router)
app.include_router(subscription_router)
app.include_router(campaign_router)
app.include_router(billing_router)
app.include_router(gateway_router)
app.include_router(finance_router)
app.include_router(shop_router)
app.include_router(menu_router)
app.include_router(photo_router)
app.include_router(public_router)
app.include_router(kitchen_router)


@app.get("/health/live")
async def live():
    return {"status": "alive"}


@app.get("/health/ready")
async def ready(response: Response):
    response.headers["Cache-Control"] = "no-store"
    db, cache = await asyncio.gather(
        asyncio.wait_for(app.state.pool.fetchval("SELECT 1"), timeout=3),
        asyncio.wait_for(app.state.cache.ping(), timeout=3),
        return_exceptions=True,
    )
    checks = {"postgres": db == 1, "redis": cache is True}
    if not all(checks.values()):
        response.status_code = 503
    return checks
