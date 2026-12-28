"""Per-worker safety limits before authentication, JSON parsing or Redis calls."""

from asyncio import timeout
from time import monotonic

from starlette.exceptions import HTTPException
from starlette.responses import Response
from starlette.types import ASGIApp, Message, Receive, Scope, Send


class Budget:
    def __init__(self, burst: int, per_second: int, concurrent: int):
        self.burst = burst
        self.rate = per_second
        self.tokens = float(burst)
        self.previous = monotonic()
        self.active = 0
        self.maximum = concurrent

    def take(self, now: float) -> bool:
        # One event loop per worker. No await between checking and reserving.
        self.tokens = min(self.burst, self.tokens + (now - self.previous) * self.rate)
        self.previous = now
        if self.active >= self.maximum or self.tokens < 1:
            return False
        self.tokens -= 1
        self.active += 1
        return True


class Admission:
    def __init__(self, app: ASGIApp):
        self.app = app
        # Fixed buckets, never allocate a new counter per untrusted URL.
        # Startup readiness plus six live/ready pairs can arrive in one burst.
        # Separate liveness from the database-backed readiness check.
        self.live = Budget(8, 1, 1)
        self.ready = Budget(8, 2, 2)
        self.public = Budget(48, 15, 12)
        self.upload = Budget(4, 1, 2)
        self.merchant = Budget(36, 10, 12)
        self.events = Budget(16, 5, 4)
        self.sockets = Budget(32, 5, 64)
        self.other = Budget(12, 3, 4)

    def bucket(self, scope: Scope) -> Budget:
        path = scope["path"]
        if scope["type"] == "websocket":
            return self.sockets
        if path == "/health/live":
            return self.live
        if path == "/health/ready":
            return self.ready
        if path in ("/v1/gateway/webhook", "/v1/whatsapp/webhook"):
            return self.events
        if path == "/v1/shops/photo" and scope["method"] == "POST":
            return self.upload
        if path.startswith("/v1/public/"):
            return self.public
        if path.startswith("/v1/shops") or path in ("/v1/me", "/v1/admin/me"):
            return self.merchant
        return self.other

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] not in ("http", "websocket"):
            return await self.app(scope, receive, send)
        lane = self.bucket(scope)
        if not lane.take(monotonic()):
            if scope["type"] == "websocket":
                await send({"type": "websocket.close", "code": 1013})
            else:
                await Response(
                    status_code=429,
                    headers={"Retry-After": "2", "Cache-Control": "no-store"},
                )(scope, receive, send)
            return
        try:
            if scope["type"] == "websocket":
                return await self.app(scope, receive, send)
            limit = 65536
            if lane is self.upload:
                limit = 5 * 1024 * 1024
            elif lane is self.events:
                limit = 1024 * 1024
            for name, value in scope["headers"]:
                if name == b"content-length" and (
                    not value.isdigit() or len(value) > 10 or int(value) > limit
                ):
                    return await Response(
                        status_code=413, headers={"Cache-Control": "no-store"}
                    )(scope, receive, send)
            remaining = limit
            deadline = monotonic() + (30 if lane is self.upload else 12)

            async def bounded() -> Message:
                nonlocal remaining
                try:
                    async with timeout(max(0, deadline - monotonic())):
                        frame = await receive()
                except TimeoutError:
                    raise HTTPException(408) from None
                remaining -= len(frame.get("body", b""))
                if remaining < 0:
                    raise HTTPException(413)
                return frame

            await self.app(scope, bounded, send)
        finally:
            lane.active -= 1
