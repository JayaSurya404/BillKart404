import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import asyncpg
from fastapi import FastAPI, Response
from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict
from redis.asyncio import Redis


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")
    postgres_password: SecretStr = Field(min_length=24)
    redis_password: SecretStr = Field(min_length=24)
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
        Redis(
            host="127.0.0.1",
            port=settings.redis_port,
            password=settings.redis_password.get_secret_value(),
            max_connections=4,
            socket_connect_timeout=1,
            socket_timeout=1,
        ) as cache,
    ):
        app.state.pool = pool
        app.state.cache = cache
        yield


app = FastAPI(title="BillKart development API", lifespan=lifespan)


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
