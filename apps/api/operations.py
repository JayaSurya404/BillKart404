"""MFA-protected platform operations."""

import json
from typing import Literal
from uuid import UUID

from crm import Strict, throttle
from fastapi import APIRouter, HTTPException, Request, Response
from identity import verify
from pydantic import Field, model_validator

router = APIRouter()


class Operation(Strict):
    action: Literal[
        "list",
        "audit",
        "approve",
        "suspend",
        "open",
        "close",
        "investigate",
        "clear",
        "export",
        "pilot_monitor",
        "pilot_activate",
        "pilot_pause",
    ]
    days_back: int = Field(default=0, strict=True, ge=0, le=30)
    readiness_confirmed: bool = Field(default=False, strict=True)
    shop: UUID | None = None
    revision: int | None = Field(default=None, strict=True, ge=0, le=2147483646)
    queue: Literal[
        "all",
        "support",
        "finance",
        "unreviewed",
        "approved",
        "suspended",
        "subscriptions",
    ] = "all"
    search: str = Field(default="", max_length=80, pattern=r"^[^\x00]*$")
    offset: int = Field(default=0, strict=True, ge=0, le=1000000)

    @model_validator(mode="after")
    def target(self):
        if self.readiness_confirmed != (self.action == "pilot_activate"):
            raise ValueError("Confirm agreement, KYC, QR and training for activation")
        if self.action != "pilot_monitor" and self.days_back:
            raise ValueError("Only pilot monitoring accepts a day selection")
        if self.action == "pilot_monitor":
            if (
                self.shop is not None
                or self.revision is not None
                or self.search
                or self.queue != "all"
            ):
                raise ValueError("Unexpected pilot report filter")
        elif self.action == "audit":
            if (
                self.shop is None
                or self.revision is not None
                or self.search
                or self.queue != "all"
            ):
                raise ValueError("Audit requires a shop and offset only")
        elif self.action in ("list", "export"):
            if self.shop is not None or self.revision is not None:
                raise ValueError("Unexpected target")
        elif self.shop is None or self.revision is None:
            raise ValueError("Shop and revision required")
        return self


@router.post("/v1/shops/operations")
async def operations(body: Operation, request: Request, response: Response):
    response.headers["Cache-Control"] = "private, no-store"
    uid, _, aal = await verify(request)
    if aal != "aal2":
        raise HTTPException(403, "Administrator with MFA required")
    async with request.app.state.identity.acquire(timeout=3) as db, db.transaction():
        await db.execute(
            "SELECT set_config('billkart.user_id',$1,true),set_config('billkart.aal',$2,true)",
            str(uid),
            aal,
        )
        await throttle(request, db, "operations", 45)
        if body.action == "pilot_monitor":
            report = await db.fetchval(
                "SELECT identity.pilot_monitor($1,$2)", body.days_back, body.offset
            )
            if not report:
                raise HTTPException(403, "Access denied")
            return json.loads(report)
        if body.action == "audit":
            history = await db.fetchval(
                "SELECT identity.operations('audit',$1,NULL,'',$2)",
                body.shop,
                body.offset,
            )
            if not history:
                raise HTTPException(403, "Access denied")
            return json.loads(history)
        await db.execute(
            "SELECT set_config('billkart.directory_filter',$1,true)", body.queue
        )
        raw = await db.fetchval(
            "SELECT identity.pilot_operations($1,$2,$3,$4,$5)",
            body.action,
            body.shop,
            body.revision,
            body.search.strip(),
            body.offset,
        )
        if not raw:
            raise HTTPException(403, "Access denied")
        data = json.loads(raw)
        if data.get("conflict"):
            raise HTTPException(409, "Refresh before retrying")
        return data
