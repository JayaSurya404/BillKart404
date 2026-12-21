import asyncio
import secrets
from uuid import uuid4

import asyncpg
import pytest
from gateway import Start, enabled, valid_signature
from main import Settings
from pydantic import SecretStr, ValidationError


def test_signature_bytes():
    # RFC 4231 test case 1. No gateway event or payment is simulated.
    key = SecretStr("\x0b" * 20)
    digest = "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7"
    assert valid_signature(key, b"Hi There", digest)
    assert not valid_signature(key, b"Hi There ", digest)
    assert not valid_signature(key, b"Hi There", "")
    assert not valid_signature(key, b"Hi There", "0" * 64)


def test_fail_closed():
    cfg = Settings()  # pyright: ignore[reportCallIssue] - environment
    cfg.razorpay_shop_id = uuid4()
    cfg.razorpay_key_secret = SecretStr(secrets.token_hex())
    cfg.razorpay_webhook_secret = SecretStr(secrets.token_hex())
    cfg.razorpay_key_id = "rzp_live_" + secrets.token_hex()
    assert not enabled(cfg)
    cfg.razorpay_key_id = ""
    assert not enabled(cfg)
    with pytest.raises(ValidationError):
        Start.model_validate({"reference": "AABBCCDDEE", "amount": 1})


async def permissions():
    cfg = Settings()  # pyright: ignore[reportCallIssue] - environment
    db = await asyncpg.connect(
        host="127.0.0.1",
        database="billkart",
        user="bk_gateway",
        port=cfg.postgres_port,
        password=cfg.gateway_password.get_secret_value(),
    )
    try:
        shop = uuid4()
        assert not await db.fetch("SELECT * FROM identity.claim_upi_v2($1)", shop)
        with pytest.raises(asyncpg.InsufficientPrivilegeError):
            await db.fetch("SELECT * FROM identity.claim_upi($1)", shop)
        assert not await db.fetch("SELECT * FROM identity.finance_claim($1)", shop)
        with pytest.raises(asyncpg.InsufficientPrivilegeError):
            await db.fetch("SELECT identity.finance_report($1,0)", shop)
        with pytest.raises(asyncpg.InsufficientPrivilegeError):
            await db.fetch("SELECT * FROM identity.refunds")
        assert not await db.fetchval("SELECT identity.bound_upi($1,NULL)", shop)
        assert not await db.fetchval(
            "SELECT identity.wake_upi($1,NULL,NULL,NULL)", shop
        )
        assert not await db.fetchval(
            "SELECT identity.bind_upi($1,$2,NULL,0)", shop, uuid4()
        )
        with pytest.raises(asyncpg.InsufficientPrivilegeError):
            await db.execute(
                "SELECT identity.finish_upi($1,$2,NULL,NULL,0,'review')", shop, uuid4()
            )
        assert not await db.fetchval(
            "SELECT identity.finish_upi_v2($1,$2,NULL,NULL,0,'review',$3)",
            shop,
            uuid4(),
            uuid4(),
        )
        with pytest.raises(asyncpg.InsufficientPrivilegeError):
            await db.fetch("SELECT * FROM identity.cash_orders")
        with pytest.raises(asyncpg.InsufficientPrivilegeError):
            await db.fetch("SELECT identity.cash_counter($1,NULL,NULL)", shop)
    finally:
        await db.close()


def test_worker_permissions():
    asyncio.run(permissions())
