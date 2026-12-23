from io import BytesIO

import pytest
from fastapi import HTTPException
from photos import MAX_BYTES, thumbnail
from PIL import Image


def sample(fmt="PNG"):
    buf = BytesIO()
    photo = Image.new("RGB", (960, 640), "orange")
    tags = Image.Exif()
    tags[270] = "private description"
    photo.save(buf, format=fmt, exif=tags)
    return buf.getvalue()


@pytest.mark.parametrize("fmt", ["JPEG", "WEBP", "PNG"])
def test_photo_normalized(fmt):
    data = thumbnail(sample(fmt), "image/" + fmt.lower())
    with Image.open(BytesIO(data)) as im:
        assert im.format == "WEBP" and im.size == (480, 320)
        assert not im.getexif()
        assert b"private description" not in data


@pytest.mark.parametrize(
    "raw,mime,status",
    [
        (b"<svg/>", "image/svg+xml", 415),
        (b"bad data", "image/png", 422),
        (sample(), "image/jpeg", 422),
        (sample("TIFF"), "image/tiff", 415),
        (sample("TIFF"), "image/png", 422),
        (bytes(MAX_BYTES + 1), "image/png", 413),
    ],
)
def test_invalid_photo(raw, mime, status):
    with pytest.raises(HTTPException) as exc:
        thumbnail(raw, mime)
    assert exc.value.status_code == status
