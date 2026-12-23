"""Exercise a disposable local database restore and a loopback TLS container rollback."""

import json
import os
import shutil
import ssl
import subprocess as sp
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from uuid import uuid4

from dotenv import dotenv_values
from websockets.exceptions import InvalidStatus

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "infra"))
from probe import verify


def run(*args, **kwargs):
    return sp.check_output(args, **kwargs).strip()


def restore():
    pg = ["docker", "compose", "exec", "-T", "postgres"]

    def sql(db, query):
        return run(
            *pg,
            "psql",
            "-XAtq",
            "-U",
            "billkart",
            "-d",
            db,
            "-v",
            "ON_ERROR_STOP=1",
            input=query.encode(),
        )

    # Only schema and disposable shop and sale fixtures enter the drill.
    suffix = uuid4().hex
    source, target = "source_" + suffix, "restore_" + suffix
    owned = []
    try:
        for name in [source, target]:
            run(*pg, "createdb", "-U", "billkart", name)
            owned.append(name)
        schema = sp.check_output(
            [
                *pg,
                "pg_dump",
                "-U",
                "billkart",
                "--schema-only",
                "-n",
                "identity",
                "billkart",
            ]
        )
        run(
            *pg,
            "psql",
            "-Xq",
            "-U",
            "billkart",
            "-d",
            source,
            "-v",
            "ON_ERROR_STOP=1",
            input=schema,
        )
        sql(
            source,
            """
        DO $$
        DECLARE s uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); ref text;
          other_shop uuid:=gen_random_uuid(); owner_id uuid:=gen_random_uuid(); grant_id uuid;
        BEGIN
          INSERT INTO identity.pilot_policy(mode) VALUES('local');
          INSERT INTO identity.shops VALUES(s,'restore drill');
          INSERT INTO identity.settings(shop_id,sealed,token_reset) VALUES(s,'test','00:00');
          INSERT INTO identity.shops VALUES(other_shop,'second tenant');
          INSERT INTO identity.memberships VALUES(s,u,'cashier'),(other_shop,owner_id,'owner');
          INSERT INTO identity.memberships(shop_id,user_id,role) VALUES(other_shop,u,'cashier')
            RETURNING access_id INTO grant_id;
          PERFORM set_config('billkart.user_id',owner_id::text,true);
          ASSERT identity.staff_remove(other_shop,grant_id,false);
          INSERT INTO identity.privacy_log(shop_id,subject,kind) VALUES(other_shop,u,'opt_out');
          INSERT INTO identity.customers(shop_id,subject,until_at)
            VALUES(other_shop,u,now()-interval '1 day');
          INSERT INTO identity.cash_orders(shop_id,link,attempt,request,items,total,source,created_by)
          VALUES(s,gen_random_uuid(),gen_random_uuid(),'[]','[]',12500,'staff',u)
          RETURNING reference INTO ref;
          PERFORM set_config('billkart.user_id',u::text,true);
          ASSERT identity.cash_counter(s,ref,15000)->>'status'='paid';
        END $$;
        """,
        )
        ledger = """SELECT o.reference, o.total, o.tender, o.change_due, o.token,
        o.received_at, j.amount, j.debit, j.credit FROM identity.cash_orders o
        JOIN identity.journal j USING(shop_id, reference)
        WHERE o.total=12500 AND o.tender=15000 AND o.change_due=2500
          AND o.token=1 AND j.amount=o.total AND j.debit='drawer' AND j.credit='sales'"""
        baseline = sql(source, ledger)
        assert baseline and len(baseline.splitlines()) == 1
        snapshot = time.monotonic()
        backup = sp.check_output([*pg, "pg_dump", "-U", "billkart", "-Fc", source])
        start = time.monotonic()
        run(
            *pg,
            "pg_restore",
            "--exit-on-error",
            "-U",
            "billkart",
            "-d",
            target,
            input=backup,
        )
        assert sql(target, "SELECT count(*) FROM identity.shops") == b"2"
        assert (
            sql(target, "SET ROLE bk_identity; SELECT count(*) FROM identity.shops")
            == b"0"
        )
        assert (
            sql(
                target,
                "SELECT to_regprocedure('identity.placement(uuid,uuid,text,uuid)') IS NOT NULL",
            )
            == b"t"
        )
        assert (
            sql(target, "SET ROLE bk_identity; SELECT identity.release_ready(false)")
            == b"t"
        )
        assert sql(target, ledger) == baseline
        sql(
            target,
            """
        DO $$
        DECLARE sale identity.cash_orders;
        BEGIN
          SELECT * INTO STRICT sale FROM identity.cash_orders;
          ASSERT EXISTS(SELECT FROM identity.staff_cutoffs c JOIN identity.privacy_log p
            ON p.shop_id=c.shop_id AND p.subject=c.user_id
            WHERE c.user_id=sale.received_by AND c.shop_id<>sale.shop_id AND p.kind='opt_out');
          ASSERT (SELECT count(*) FROM identity.customers)=1;
          PERFORM identity.purge_crm();
          ASSERT NOT EXISTS(SELECT FROM identity.customers);
          ASSERT (SELECT count(*) FROM identity.privacy_log WHERE kind='opt_out')=1;
          PERFORM set_config('billkart.user_id',sale.received_by::text,true);
          SET LOCAL ROLE bk_identity;
          ASSERT (SELECT count(*) FROM identity.shops)=1;
          ASSERT (SELECT name FROM identity.shops)='restore drill';
          ASSERT identity.cash_counter(sale.shop_id,sale.reference,15000)->>'token'='1';
          RESET ROLE;
          ASSERT (SELECT count(*) FROM identity.journal)=1;
        END $$;
        """,
        )
        assert sql(target, ledger) == baseline
        print(
            f"Dump {start - snapshot:.2f}s, restore including checks {time.monotonic() - start:.2f}s. Sale, change, token, journal, retry, revoked access, retention and opt-out checks passed."
        )
    finally:
        for db in reversed(owned):
            run(*pg, "dropdb", "-U", "billkart", db)


def container(tmp):
    openssl = shutil.which("openssl") or "C:/Program Files/Git/usr/bin/openssl.exe"
    run(
        openssl,
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=localhost",
        "-addext",
        "subjectAltName=IP:127.0.0.1",
        "-keyout",
        "key.pem",
        "-out",
        "cert.pem",
        cwd=tmp,
        stderr=sp.DEVNULL,
    )
    # On Linux run with the test runner UID for the private TLS mount.
    uid = os.getuid() if hasattr(os, "getuid") else 10001
    context = ssl.create_default_context(cafile=str(Path(tmp) / "cert.pem"))
    cfg = dotenv_values(".env")
    names = ["IDENTITY_PASSWORD", "GATEWAY_PASSWORD", "SHOP_KEY", "REDIS_PASSWORD"]
    env = dict(os.environ, **{n: cfg[n] for n in names})
    db = run("docker", "compose", "ps", "-q", "postgres").decode()
    network = next(
        iter(
            json.loads(
                run(
                    "docker",
                    "inspect",
                    "--format",
                    "{{json .NetworkSettings.Networks}}",
                    db,
                )
            )
        )
    )
    image = run(
        "docker", "image", "inspect", "--format", "{{.Id}}", "billkart-phase16:local"
    ).decode()
    assert (
        run("docker", "image", "inspect", "--format", "{{.Config.User}}", image)
        == b"10001:10001"
    )
    for bad in (False, True, False):
        cid = run(
            "docker",
            "run",
            "-d",
            "--read-only",
            "--cap-drop=ALL",
            "--user",
            str(uid or 10001),
            "--network",
            network,
            "-p",
            "127.0.0.1::8000",
            "-v",
            str(tmp) + ":/tls:ro",
            *[item for n in names for item in ("-e", n)],
            "-e",
            "ENVIRONMENT=local",
            "-e",
            "POSTGRES_HOST=postgres",
            "-e",
            "POSTGRES_PORT=5432",
            "-e",
            "REDIS_HOST=redis",
            "-e",
            "REDIS_PORT=" + ("1" if bad else "6379"),
            image,
            "/app/.venv/bin/uvicorn",
            "main:app",
            "--host",
            "0.0.0.0",
            "--port",
            "8000",
            "--no-access-log",
            "--ssl-keyfile",
            "/tls/key.pem",
            "--ssl-certfile",
            "/tls/cert.pem",
            env=env,
        ).decode()
        try:
            host = run("docker", "port", cid, "8000/tcp").decode()
            for _ in range(40):
                try:
                    with urllib.request.urlopen(
                        "https://" + host + "/health/ready", context=context, timeout=6
                    ) as response:
                        assert not bad and json.load(response) == {
                            "postgres": True,
                            "redis": True,
                        }
                    break
                except urllib.error.HTTPError as e:
                    assert bad and e.code == 503 and json.load(e)["redis"] is False
                    break
                except (urllib.error.URLError, OSError):
                    time.sleep(0.5)
            else:
                raise AssertionError("Container did not respond")
            if bad:
                try:
                    verify(host, "http://127.0.0.1:3000", context)
                except RuntimeError as error:
                    assert str(error) == "ready returned HTTP 503"
                else:
                    raise AssertionError("Probe accepted broken Redis")
            else:
                verify(host, "http://127.0.0.1:3000", context)
                try:
                    verify(host, "https://wrong.invalid", context)
                except InvalidStatus as error:
                    assert error.response.status_code == 403
                else:
                    raise AssertionError("Unexpected origin accepted")
            print(
                "Unhealthy candidate rejected"
                if bad
                else "HTTPS ready and WSS denied unknown ticket and wrong origin"
            )
        finally:
            run("docker", "rm", "-f", cid)


if __name__ == "__main__":
    restore()
    with tempfile.TemporaryDirectory() as tmp:
        container(tmp)
