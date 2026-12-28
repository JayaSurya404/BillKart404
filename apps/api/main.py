import asyncio
import re
import ssl
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Literal
from uuid import UUID

import asyncpg
import httpx2
from admission import Admission
from billing import router as billing_router
from campaigns import router as campaign_router
from crm import retention
from crm import router as crm_router
from fastapi import FastAPI, Response
from fastapi.exceptions import RequestValidationError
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
from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from redis.asyncio import Redis
from shops import router as shop_router
from sponsorships import router as sponsor_router
from subscriptions import router as subscription_router
from subscriptions import run_subscriptions
from whatsapp import router as whatsapp_router
from whatsapp import run_whatsapp


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "apps/api/.env"), extra="ignore", hide_input_in_errors=True
    )
    local_sponsors: bool = False
    messaging_password: SecretStr = SecretStr("")
    wa_shop_id: UUID | None = None
    wa_waba_id: str = ""
    wa_phone_id: str = ""
    wa_sender: str = ""
    wa_access_token: SecretStr = SecretStr("")
    wa_app_secret: SecretStr = SecretStr("")
    wa_verify_token: SecretStr = SecretStr("")
    wa_test_recipient: SecretStr = SecretStr("")
    wa_send_enabled: bool = False
    wa_offer_verification: bool = False
    wa_receipt_template: str = "billkart_paid_v1"
    wa_ready_template: str = "billkart_ready_v1"
    gateway_password: SecretStr = Field(min_length=32)
    razorpay_shop_id: UUID | None = None
    razorpay_key_id: str = ""
    razorpay_key_secret: SecretStr = SecretStr("")
    razorpay_webhook_secret: SecretStr = SecretStr("")
    environment: Literal["local", "staging", "production"] = "local"
    web_origin: str = "http://127.0.0.1:3000"
    postgres_host: str = "127.0.0.1"
    redis_host: str = "127.0.0.1"
    redis_user: str | None = None
    # Read only by local administration tests. Never create a privileged API pool.
    postgres_password: SecretStr = SecretStr("")

    @model_validator(mode="after")
    def deployment(self):
        if self.environment != "local":
            if (
                not re.fullmatch(r"https://[a-z0-9.-]+", self.web_origin)
                or not self.supabase_url
                or not self.supabase_publishable_key
                or not self.redis_user
                or self.postgres_password.get_secret_value()
            ):
                raise ValueError(
                    "Require HTTPS, Supabase and restricted database credentials"
                )
            if not self.postgres_host.endswith(
                ".rds.amazonaws.com"
            ) or not self.redis_host.endswith(".cache.amazonaws.com"):
                raise ValueError("Require managed database and cache endpoints")
            if not re.fullmatch("[a-fA-F0-9]{64}", self.shop_key.get_secret_value()):
                raise ValueError("Invalid shop encryption configuration")
        return self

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
    managed = settings.environment != "local"
    tls = ssl.create_default_context(cafile="/app/rds.pem") if managed else False
    async with (
        asyncpg.create_pool(
            host=settings.postgres_host,
            ssl=tls,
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
            host=settings.postgres_host,
            ssl=tls,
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
            host=settings.postgres_host,
            ssl=tls,
            port=settings.postgres_port,
            database="billkart",
            user="bk_gateway",
            password=settings.gateway_password.get_secret_value(),
            min_size=0,
            max_size=3,
            timeout=3,
            command_timeout=3,
        ) as gateway,
        asyncpg.create_pool(
            host=settings.postgres_host,
            ssl=tls,
            port=settings.postgres_port,
            database="billkart",
            user="bk_messaging",
            password=settings.messaging_password.get_secret_value(),
            min_size=0,
            max_size=3,
            timeout=3,
            command_timeout=4,
        ) as messaging,
        httpx2.AsyncClient(timeout=6, follow_redirects=False) as http,
        Redis(
            host=settings.redis_host,
            ssl=managed,
            username=settings.redis_user,
            port=settings.redis_port,
            password=settings.redis_password.get_secret_value(),
            max_connections=12,
            socket_connect_timeout=1,
            socket_timeout=1,
        ) as cache,
    ):
        app.state.sponsor_pool = sponsor_pool
        app.state.identity = identity
        app.state.http = http
        app.state.settings = settings
        app.state.cache = cache
        app.state.gateway = gateway
        app.state.messaging = messaging
        app.state.wa_verified_until = 0.0
        app.state.wa_templates = {}
        workers = [
            asyncio.create_task(run_live(app.state)),
            asyncio.create_task(retention(app.state)),
        ]
        if (
            settings.environment == "local"
            and settings.messaging_password.get_secret_value()
        ):
            workers.append(asyncio.create_task(run_whatsapp(app.state)))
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
app.add_middleware(Admission)


@app.exception_handler(RequestValidationError)
async def invalid_input(request, exc):
    # Validation details can include submitted contact, payment or token data.
    return JSONResponse(
        {"detail": "Invalid request"},
        status_code=422,
        headers={"Cache-Control": "private, no-store"},
    )


@app.exception_handler(asyncpg.CheckViolationError)
async def sale_conflict(request, exc):
    if exc.constraint_name == "registration_closed":
        return JSONResponse(
            {"detail": "Merchant registration closed"},
            status_code=403,
            headers={"Cache-Control": "no-store"},
        )
    if exc.constraint_name == "pilot_closed":
        return JSONResponse(
            {"detail": "New sales unavailable"},
            status_code=409,
            headers={"Cache-Control": "no-store"},
        )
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
app.include_router(whatsapp_router)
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
    db, gateway, cache = await asyncio.gather(
        asyncio.wait_for(
            app.state.identity.fetchval(
                "SELECT current_user='bk_identity' AND identity.release_ready($1) "
                "AND has_function_privilege('identity.kitchen_page(uuid,text,text,integer,integer,integer)', 'EXECUTE')",
                app.state.settings.environment != "local",
            ),
            timeout=3,
        ),
        asyncio.wait_for(
            app.state.gateway.fetchval(
                """SELECT current_user='bk_gateway' AND has_function_privilege(
                     'identity.claim_upi_v2(uuid)', 'EXECUTE')
                   AND has_function_privilege(
                     'identity.finish_upi_v2(uuid,uuid,text,text,bigint,text,uuid)', 'EXECUTE')"""
            ),
            timeout=3,
        ),
        asyncio.wait_for(app.state.cache.ping(), timeout=3),
        return_exceptions=True,
    )
    checks = {"postgres": db is True and gateway is True, "redis": cache is True}
    if not all(checks.values()):
        response.status_code = 503
    return checks
