import asyncio
import json
import os
import re
import sys
from pathlib import Path
from urllib.parse import urlsplit

import httpx2
import uvicorn
from fastapi import FastAPI, Request, Response

sys.path.insert(0, "apps/api")
from gateway import enabled, valid_signature
from main import Settings

cfg = Settings()
if not enabled(cfg):
    raise SystemExit("Test gateway required")
app = FastAPI(openapi_url=None, docs_url=None, redoc_url=None)


@app.post("/v1/gateway/webhook")
async def forward(request: Request):
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > 262144:
            return Response(status_code=413)
        raw.extend(chunk)
    sig = request.headers.get("x-razorpay-signature", "")
    if not valid_signature(cfg.razorpay_webhook_secret, raw, sig):
        return Response(status_code=400)
    async with httpx2.AsyncClient() as local:

        async def send():
            return await local.post(
                "http://127.0.0.1:8000/v1/gateway/webhook",
                content=bytes(raw),
                headers={
                    "x-razorpay-signature": sig,
                    "x-razorpay-event-id": request.headers.get(
                        "x-razorpay-event-id", ""
                    ),
                    "content-type": "application/json",
                },
            )

        r = await send()
        if (
            r.status_code == 200
            and "--check-replay" in sys.argv
            and str(json.loads(raw).get("event", "")).startswith("subscription.")
        ):
            print(
                "Signed subscription delivery and replay",
                r.status_code,
                (await send()).status_code,
                flush=True,
            )
        else:
            print("Signed delivery", r.status_code, flush=True)
        return Response(status_code=r.status_code)


async def run():
    async with httpx2.AsyncClient() as c:
        hooks = (
            await c.get(
                "https://api.razorpay.com/v1/webhooks",
                auth=(cfg.razorpay_key_id, cfg.razorpay_key_secret.get_secret_value()),
            )
        ).json()["items"]
        host = urlsplit(
            next(
                h["url"]
                for h in hooks
                if h["active"] and h["url"].endswith("/v1/gateway/webhook")
            )
        ).hostname
        if not re.fullmatch(r"[a-z0-9-]+\.ngrok-free\.dev", host or ""):
            raise SystemExit("Check sandbox domain")
    config = Path(os.environ["LOCALAPPDATA"]) / "ngrok" / "ngrok.yml"
    image = "ngrok/ngrok@sha256:f4aecc0b87f9c830930268d0f607aa27866a7a486da99b35d7bf3ffd72c9636e"
    name = "billkart-test-hook-" + os.urandom(5).hex()
    proc = await asyncio.create_subprocess_exec(
        "docker",
        "run",
        "--rm",
        "--name",
        name,
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
        "-v",
        str(config) + ":/config.yml:ro",
        image,
        "http",
        "--config=/config.yml",
        "--url=https://" + host,
        "--inspect=false",
        "host.docker.internal:18761",
        stdout=asyncio.subprocess.DEVNULL,
        stderr=asyncio.subprocess.PIPE,
    )
    server = uvicorn.Server(
        uvicorn.Config(
            app,
            host="127.0.0.1",
            port=18761,
            access_log=False,
            log_level="critical",
            limit_concurrency=12,
        )
    )
    try:
        await asyncio.wait(
            [asyncio.create_task(server.serve()), asyncio.create_task(proc.wait())],
            timeout=1800,
            return_when=asyncio.FIRST_COMPLETED,
        )
        if proc.returncode is not None:
            print(
                "tunnel exited",
                proc.returncode,
                re.findall(
                    r"ERR_NGROK_\d+", (await proc.stderr.read()).decode(errors="ignore")
                ),
            )
    finally:
        server.should_exit = True
        if proc.returncode is None:
            stop = await asyncio.create_subprocess_exec(
                "docker", "stop", name, stdout=asyncio.subprocess.DEVNULL
            )
            await stop.wait()


asyncio.run(run())
