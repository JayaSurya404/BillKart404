"""Campaign requests and internal review only. No provider sends."""

import json
from datetime import datetime
from typing import Literal
from uuid import UUID

from crm import Strict, throttle
from fastapi import APIRouter, HTTPException, Request, Response
from identity import verify
from pydantic import Field, model_validator

router = APIRouter(prefix="/v1/shops")


class Campaign(Strict):
    action: Literal[
        "list", "request", "approve", "reject", "reserve", "stop", "halt", "resume"
    ]
    id: UUID | None = None
    template: str | None = Field(default=None, pattern=r"^[a-z0-9_]{1,80}$")
    scheduled: datetime | None = None
    cap: int | None = Field(default=None, strict=True, ge=1, le=1000)
    offset: int = Field(default=0, strict=True, ge=0, le=1000000)

    @model_validator(mode="after")
    def validate_action(self):
        if (self.action in ("list", "halt", "resume")) != (self.id is None):
            raise ValueError("Check campaign ID")
        if self.action == "request":
            if (
                not self.template
                or not self.scheduled
                or not self.scheduled.tzinfo
                or not self.cap
            ):
                raise ValueError(
                    "Enter a template name, offset-aware time and audience limit"
                )
        elif any(v is not None for v in (self.template, self.scheduled, self.cap)):
            raise ValueError("Requests cannot be edited during review")
        return self


async def control(shop_id, body: Campaign, request: Request, response: Response):
    admin = shop_id is None
    if (admin and body.action in ("request", "reserve")) or (
        not admin and body.action in ("approve", "reject", "halt", "resume")
    ):
        raise HTTPException(403, "Invalid role")
    response.headers["Cache-Control"] = "private, no-store"
    uid, _, aal = await verify(request)
    if admin and aal != "aal2":
        raise HTTPException(403, "Administrator with MFA required")
    async with request.app.state.identity.acquire(timeout=3) as db, db.transaction():
        await db.execute(
            "SELECT set_config('billkart.user_id',$1,true),set_config('billkart.aal',$2,true)",
            str(uid),
            aal or "",
        )
        await throttle(
            request,
            db,
            "campaign-stop" if body.action in ("stop", "halt") else "campaign",
            30,
        )
        raw = await db.fetchval(
            "SELECT identity.campaign_control($1,$2,$3,$4,$5,$6,$7)",
            shop_id,
            body.action,
            body.id,
            body.template,
            body.scheduled,
            body.cap,
            body.offset,
        )
        if not raw:
            raise HTTPException(403, "Access denied")
        result = json.loads(raw)
        if result.get("conflict"):
            raise HTTPException(409, "Check current status and eligibility")
        totals = await db.fetchval("SELECT identity.campaign_totals($1)", shop_id)
        if not totals:
            raise HTTPException(403, "Access denied")
        result["totals"] = json.loads(totals)
        return result


@router.post("/campaigns")
async def campaigns(
    shop_id: UUID, body: Campaign, request: Request, response: Response
):
    return await control(shop_id, body, request, response)


@router.post("/campaign-review")
async def review(body: Campaign, request: Request, response: Response):
    return await control(None, body, request, response)
