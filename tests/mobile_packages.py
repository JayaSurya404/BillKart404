"""Check built Android variants without extracting files or printing their contents."""

import json
from pathlib import Path
from zipfile import ZipFile

OUTPUT = Path("apps/mobile/android/app/build/outputs")


def verify(path: Path, debug: bool) -> None:
    bundle = path.suffix == ".aab"
    prefix = "base/" if bundle else ""
    with ZipFile(path) as archive:
        manifest = archive.read(
            "base/manifest/AndroidManifest.xml" if bundle else "AndroidManifest.xml"
        )
        scheme = "billkart-dev".encode("utf8" if bundle else "utf-16-le")
        assert (scheme in manifest) == debug, "Unexpected development intent filter"
        assets = prefix + "assets/"
        config = json.loads(archive.read(assets + "capacitor.config.json"))
        assert "server" not in config and config["loggingBehavior"] == "none"
        home = archive.read(assets + "public/index.html")
        assert (b"Merchant dashboard" in home) == debug
        assert (b"Release preview" in home) != debug
        if not debug:
            assert b"data-route" not in home and b"<script" not in home
        for entry in archive.namelist():
            name = entry.lower().split("/")[-1]
            assert not name.startswith(".env")
            assert not name.endswith((".pem", ".key", ".p12", ".jks", ".keystore"))
            assert name != "google-services.json"
            if not (entry.startswith(assets) or name.endswith(".dex")):
                continue
            data = archive.read(entry)
            for marker in (
                b"PRIVATE KEY-----",
                b"SUPABASE_SERVICE_ROLE_KEY",
                b"RAZORPAY_KEY_SECRET",
                b"WA_ACCESS_TOKEN",
            ):
                assert marker not in data, "Unexpected confidential material marker"
            if not debug:
                assert b"127.0.0.1:3000" not in data and b"billkart-dev://" not in data
    print(path.name, "package checks passed")


if __name__ == "__main__":
    for variant in ("debug", "release"):
        for kind, suffix in (("apk", "apk"), ("bundle", "aab")):
            (artifact,) = (OUTPUT / kind / variant).glob(f"*.{suffix}")
            verify(artifact, variant == "debug")
