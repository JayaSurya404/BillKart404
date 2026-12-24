"""Fail closed on unhealthy dependencies, TLS failures or missing live ticket enforcement."""

import asyncio
import json
import re
import secrets
import ssl
import sys
import time
from http.client import HTTPSConnection

from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed
from websockets.typing import Origin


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


async def check_socket(
    host: str, origin: str, context: ssl.SSLContext, *, open_timeout: float = 25
) -> None:
    started = time.monotonic()
    stage = "opening handshake"
    try:
        async with connect(
            "wss://" + host + "/v1/live",
            ssl=context,
            origin=Origin(origin),
            proxy=None,
            open_timeout=open_timeout,
            close_timeout=5,
        ) as socket:
            opened = time.monotonic()
            stage = "ticket send"
            # Use the real ticket length so the API must also check Redis.
            async with asyncio.timeout(5):
                await socket.send(secrets.token_urlsafe(32))
                stage = "ticket rejection"
                try:
                    await socket.recv()
                except ConnectionClosed as error:
                    if not error.rcvd or error.rcvd.code != 1008:
                        raise RuntimeError(
                            "Missing ticket rejection close code"
                        ) from None
                else:
                    raise RuntimeError("Server returned data for invalid ticket")
            stage = "connection close"
    except TimeoutError:
        elapsed = time.monotonic() - started
        raise TimeoutError(f"WSS {stage} timed out after {elapsed:.2f}s") from None
    print(
        f"WSS handshake {(opened - started) * 1000:.1f} ms, "
        f"ticket denial and close {(time.monotonic() - opened) * 1000:.1f} ms"
    )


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
