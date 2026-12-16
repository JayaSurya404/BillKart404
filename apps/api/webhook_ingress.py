"""Local sandbox only. Expose this listener alone through the HTTPS tunnel."""

import asyncio

import httpx2
from fastapi import FastAPI, Request, Response

app = FastAPI(openapi_url=None, redirect_slashes=False)


@app.post("/v1/gateway/webhook")
async def forward(request: Request):
    headers = {
        name: request.headers.get(name, "")
        for name in ("x-razorpay-signature", "x-razorpay-event-id")
    }
    if len(headers["x-razorpay-signature"]) != 64:
        return Response(status_code=400)
    raw = bytearray()
    try:
        async with asyncio.timeout(4):
            async for chunk in request.stream():
                if len(raw) + len(chunk) > 262144:
                    return Response(status_code=413)
                raw.extend(chunk)
            async with httpx2.AsyncClient(
                timeout=3, follow_redirects=False, trust_env=False
            ) as client:
                result = await client.post(
                    "http://127.0.0.1:8000/v1/gateway/webhook",
                    headers=headers,
                    content=bytes(raw),
                )
                return Response(status_code=result.status_code)
    except (TimeoutError, httpx2.HTTPError):
        return Response(status_code=503)
