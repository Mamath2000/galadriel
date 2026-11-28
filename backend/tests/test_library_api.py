"""API de consultation `/api/library/*` : comptes, couvertures, pagination par curseur, miniatures."""

from datetime import datetime
from pathlib import PurePosixPath

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import select

from app.db.models import DatePrecision, DateSource, Favorite, Folder, Photo
from app.library import thumbs
from app.main import create_app
from app.service import photo_id


@pytest.fixture
def app_client(settings):
    settings.library.mkdir(parents=True)
    app = create_app(settings)
    db = app.state.db
    with db.session() as s:
        root = Folder(rel_path="", name="")
        s.add(root)
        s.flush()

        def add(rel, when=None, precision=None):
            p = Photo(uid=photo_id(PurePosixPath(rel)), rel_path=rel, folder_id=root.id, size=1, mtime_ns=1)
            p.set_date(when, precision, DateSource.EXIF if when else DateSource.UNKNOWN)
            s.add(p)
            return p

        for i in range(6):
            add(f"1970/y{i}.jpg", datetime(1970, 1, 1), DatePrecision.YEAR)
        for d in (3, 10, 21):
            add(f"1970/jul{d}.jpg", datetime(1970, 7, d), DatePrecision.DAY)
        add("1970/aug.jpg", datetime(1970, 8, 1), DatePrecision.MONTH)
        add("1985/a.jpg", datetime(1985, 12, 24, 20, 0), DatePrecision.TIME)
        add("vrac/x.jpg")
        add("vrac/y.jpg")
        fav = add("1985/b.jpg", datetime(1985, 12, 25), DatePrecision.DAY)
        s.flush()
        s.add(Favorite(photo_id=fav.id))
    return TestClient(app), settings


def test_summary(app_client):
    client, _ = app_client
    assert client.get("/api/library/summary").json() == {
        "total": 14,
        "no_date": 2,
        "favorites": 1,
        "first_year": 1970,
        "last_year": 1985,
        "albums": [],
    }


def test_years(app_client):
    client, _ = app_client
    years = client.get("/api/library/years").json()
    assert [(y["year"], y["count"], y["undated_month"]) for y in years] == [(1970, 10, 6), (1985, 2, 0)]
    assert years[0]["months"] == [0, 0, 0, 0, 0, 0, 3, 1, 0, 0, 0, 0]
    assert len(years[0]["cover"]) == 4 and len(set(years[0]["cover"])) == 4
    assert len(years[1]["cover"]) == 2


def test_year_detail(app_client):
    client, _ = app_client
    d = client.get("/api/library/years/1970").json()
    assert d["count"] == 10
    assert [m["count"] for m in d["months"]] == [0, 0, 0, 0, 0, 0, 3, 1, 0, 0, 0, 0]
    assert len(d["months"][6]["cover"]) == 3 and d["months"][0]["cover"] == []
    assert d["undated_month"]["count"] == 6 and len(d["undated_month"]["cover"]) == 3
    assert client.get("/api/library/years/1999").status_code == 404


def test_cursor_pagination_walks_everything_in_order(app_client):
    client, _ = app_client
    seen, cursor = [], None
    while True:
        url = "/api/library/photos?limit=3" + (f"&cursor={cursor}" if cursor else "")
        page = client.get(url).json()
        assert len(page["items"]) <= 3
        seen += page["items"]
        cursor = page["next"]
        if not cursor:
            break
    assert len(seen) == 14 and len({p["uid"] for p in seen}) == 14
    dated = [p["taken_at"] for p in seen if p["taken_at"]]
    assert dated == sorted(dated)
    assert [p["taken_at"] for p in seen[-2:]] == [None, None]  # sans date à la fin


@pytest.mark.parametrize(
    "query,count",
    [("year=1970", 10), ("year=1970&month=7", 3), ("year=1970&month=0", 6), ("undated=true", 2), ("year=1985", 2)],
)
def test_photo_filters(app_client, query, count):
    client, _ = app_client
    assert len(client.get(f"/api/library/photos?{query}").json()["items"]) == count


def test_bad_cursor(app_client):
    client, _ = app_client
    assert client.get("/api/library/photos?cursor=pas-un-curseur").status_code == 422


def test_thumbnails_cached(app_client):
    client, settings = app_client
    with client.app.state.db.session() as s:
        uid = s.scalar(select(Photo.uid).where(Photo.rel_path == "1985/a.jpg"))
    url = f"/api/library/photos/{uid}/thumb/320"
    assert client.get(url).status_code == 404  # pas encore générée
    out = thumbs.thumb_path(settings.thumbs, uid, 320)
    out.parent.mkdir(parents=True)
    Image.new("RGB", (32, 24)).save(out, "WEBP")
    r = client.get(url)
    assert r.status_code == 200 and r.headers["content-type"] == "image/webp"
    assert "max-age" in r.headers["cache-control"]
    assert client.get(url, headers={"If-None-Match": r.headers["etag"]}).status_code == 304
    assert client.get(f"/api/library/photos/{uid}/thumb/999").status_code == 404
    assert client.get("/api/library/photos/..%2F..%2Fetc/thumb/320").status_code == 404
