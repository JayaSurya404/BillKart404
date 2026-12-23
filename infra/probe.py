"""Fail closed on unhealthy dependencies, TLS failures or missing live ticket enforcement."""

import asyncio
import json
import re
import secrets
import ssl
import sys
from http.client import HTTPSConnection

from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed


def check_health(host: str, context: ssl.SSLContext) -> None:
    for path, expected in (
        ("live", {"status": "alive"}),
        ("ready", {"postgres": True, "redis": True}),
    ):
        client = HTTPSConnection(host, timeout=6, context=context)
        try:
            client.request("GET", "/health/" + path)
            response = client.getresponse()
            if response.status != 200:
                raise RuntimeError(f"{path} returned HTTP {response.status}")
            if path == "ready" and response.getheader("Cache-Control") != "no-store":
                raise RuntimeError("Readiness must not be cached")
            data = json.loads(response.read(4097))
            if data != expected or (
                path == "ready" and any(v is not True for v in data.values())
            ):
                raise RuntimeError(f"Unexpected {path} response")
        finally:
            client.close()


async def check_socket(host: str, origin: str, context: ssl.SSLContext) -> None:
    async with connect(
        "wss://" + host + "/v1/live",
        ssl=context,
        origin=origin,
        proxy=None,
        open_timeout=25,
        close_timeout=5,
    ) as socket:
        # Use the real ticket length so the API must also check Redis.
        await socket.send(secrets.token_urlsafe(32))
        try:
            await asyncio.wait_for(socket.recv(), 5)
        except ConnectionClosed as error:
            if error.rcvd and error.rcvd.code == 1008:
                return
            raise RuntimeError("Missing ticket rejection close code") from None
        raise RuntimeError("Server returned data for invalid ticket")


def verify(host: str, origin: str, context: ssl.SSLContext) -> None:
    check_health(host, context)
    asyncio.run(check_socket(host, origin, context))


if __name__ == "__main__":
    if len(sys.argv) != 3 or not all(
        re.fullmatch(r"https://[a-z0-9.-]+", value) for value in sys.argv[1:]
    ):
        sys.exit("Expected HTTPS API and web origins")
    verify(
        sys.argv[1].removeprefix("https://"), sys.argv[2], ssl.create_default_context()
    )
