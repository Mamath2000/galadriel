import json
import subprocess

import pytest
from conftest import make_scan

from app.metadata import exif_datetime, exiftool_available
from app.service import safe_group


def test_exif_datetime_partial():
    assert exif_datetime("1985") == "1985:01:01 12:00:00"
    assert exif_datetime("1985-07") == "1985:07:01 12:00:00"
    assert exif_datetime("1985-07-14 08:30") == "1985:07:14 08:30:00"


@pytest.mark.parametrize("bad", ["", "..", "a/../b", "a:b", "x/\x00"])
def test_safe_group_rejects(bad):
    with pytest.raises(ValueError):
        safe_group(bad)


def test_safe_group_absolute_stays_relative():
    assert safe_group("/etc").as_posix() == "etc"


def test_safe_group_ok():
    assert safe_group("1985/Vacances d'été").as_posix() == "1985/Vacances d'été"


def test_list_and_preview(client, settings):
    make_scan(settings.inbox / "a.jpg")
    (settings.inbox / "notes.txt").write_text("x")
    photos = client.get("/api/photos").json()
    assert [p["name"] for p in photos] == ["a.jpg"]
    r = client.get(f"/api/photos/{photos[0]['id']}/preview")
    assert r.status_code == 200 and r.headers["content-type"] == "image/jpeg"
    assert client.get("/api/photos/nope/preview").status_code == 404


def test_detect_finds_photo(client, settings):
    make_scan(settings.inbox / "a.jpg")
    pid = client.get("/api/photos").json()[0]["id"]
    corners = client.post(f"/api/photos/{pid}/detect").json()["corners"]
    assert corners is not None and len(corners) == 4
    xs = [c[0] for c in corners]
    assert 0.1 < min(xs) < 0.25 and 0.75 < max(xs) < 0.9


@pytest.mark.skipif(not exiftool_available(), reason="exiftool absent")
def test_export_strips_and_injects_exif(client, settings):
    make_scan(settings.inbox / "a.jpg")
    pid = client.get("/api/photos").json()[0]["id"]
    corners = client.post(f"/api/photos/{pid}/detect").json()["corners"]
    r = client.post(
        f"/api/photos/{pid}/export",
        json={
            "corners": corners,
            "group": "1985/Vacances",
            "metadata": {"date_taken": "1985-07-14", "description": "Plage", "latitude": 48.85, "longitude": -2.3},
        },
    )
    assert r.status_code == 200, r.text
    out = settings.export / r.json()["path"]
    tags = json.loads(subprocess.run(["exiftool", "-j", "-G0", str(out)], capture_output=True, text=True).stdout)[0]
    assert "EXIF:Model" not in tags
    assert tags["EXIF:DateTimeOriginal"] == "1985:07:14 12:00:00"
    assert tags["EXIF:ImageDescription"] == "Plage"
    assert tags["EXIF:GPSLongitudeRef"] == "West"
    assert client.get("/api/photos").json()[0]["exported"]["group"] == "1985/Vacances"
    # un second export ne l'écrase pas
    r2 = client.post(f"/api/photos/{pid}/export", json={"group": "1985/Vacances"})
    assert r2.json()["path"] != r.json()["path"]


def test_export_rejects_traversal(client, settings):
    make_scan(settings.inbox / "a.jpg")
    pid = client.get("/api/photos").json()[0]["id"]
    r = client.post(f"/api/photos/{pid}/export", json={"group": "../../etc"})
    assert r.status_code == 422
    assert not (settings.export.parent / "etc").exists()


@pytest.mark.skipif(not exiftool_available(), reason="exiftool absent")
def test_batch_export(client, settings):
    for n in ("a", "b"):
        make_scan(settings.inbox / f"{n}.jpg")
    ids = [p["id"] for p in client.get("/api/photos").json()]
    r = client.post(
        "/api/batch/export",
        json={"ids": [*ids, "inconnu"], "group": "1990/Noël", "metadata": {"date_taken": "1990-12-25"}},
    )
    body = r.json()
    assert r.status_code == 200 and body["ok"] == 2 and body["failed"] == 1
    for res in body["results"][:2]:
        out = settings.export / res["path"]
        tags = json.loads(subprocess.run(["exiftool", "-j", "-G0", str(out)], capture_output=True, text=True).stdout)[0]
        assert tags["EXIF:DateTimeOriginal"] == "1990:12:25 12:00:00"
        assert tags["File:ImageWidth"] < 1100  # recadré automatiquement (original : 1200)


def test_batch_rejects_bad_group(client, settings):
    make_scan(settings.inbox / "a.jpg")
    pid = client.get("/api/photos").json()[0]["id"]
    assert client.post("/api/batch/export", json={"ids": [pid], "group": "../x"}).status_code == 422
