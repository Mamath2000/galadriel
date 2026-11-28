"""Écriture des tags dans les fichiers (XMP), relecture, index, et écran Dossiers (API)."""

import json
import subprocess

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import select

from app.db.models import Photo, Tag, TagCategory
from app.library import Scanner
from app.library.tagging import TagError, apply_tags, check_name, hierarchical
from app.main import create_app
from app.metadata import exiftool_available

pytestmark = pytest.mark.skipif(not exiftool_available(), reason="exiftool absent")


def jpg(path, *args):
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", (300, 200), (150, 140, 120)).save(path, "JPEG")
    if args:
        subprocess.run(["exiftool", "-q", "-overwrite_original", *args, str(path)], check=True)
    return path


def file_tags(path):
    out = subprocess.run(
        ["exiftool", "-j", "-XMP:Subject", "-XMP:HierarchicalSubject", "-IPTC:Keywords", str(path)],
        capture_output=True,
        text=True,
        check=True,
    )
    row = json.loads(out.stdout)[0]

    def lst(k):
        v = row.get(k, [])
        return sorted(v if isinstance(v, list) else [v])

    return lst("Subject"), lst("HierarchicalSubject"), lst("Keywords")


@pytest.fixture
def lib(settings):
    root = settings.library
    jpg(root / "1977" / "1977 - Noël" / "a.jpg", "-DateTimeOriginal=1977:12:24 20:00:00")
    jpg(root / "1977" / "1977 - Noël" / "b.jpg", "-XMP:Subject=Sapin")
    jpg(root / "1977" / "1977 - Noël" / "Matin" / "c.jpg")
    jpg(root / "1980" / "d.jpg")
    # Photo avec XMP annexe : l'écriture va dans l'annexe, pas dans le JPEG.
    e = jpg(root / "1980" / "e.jpg")
    subprocess.run(["exiftool", "-q", "-o", str(root / "1980" / "e.xmp"), "-XMP:Subject=Plage", str(e)], check=True)
    # RAW seul : XMP annexe créé, le RAW n'est jamais touché.
    (root / "1980" / "f.dng").write_bytes(b"raw")
    app = create_app(settings)
    Scanner(app.state.db, root, settings.thumbs, make_thumbs=False).scan()
    return app, root


def ids(app, *rels):
    with app.state.db.session() as s:
        return list(s.scalars(select(Photo.id).where(Photo.rel_path.in_(rels))))


def db_tags(app, rel):
    with app.state.db.session() as s:
        p = s.scalar(select(Photo).where(Photo.rel_path == rel))
        return sorted((t.category.value, t.name) for t in p.tags)


def test_names_and_hierarchy():
    assert check_name("  Saint   Malo ") == "Saint Malo"
    for bad in ("", "a|b", "a,b", "x" * 101):
        with pytest.raises(TagError):
            check_name(bad)
    assert hierarchical(TagCategory.PERSON, "Paul") == "Personnes|Paul"
    assert hierarchical(TagCategory.PLACE, "Bretagne") == "Lieux|Bretagne"
    assert hierarchical(TagCategory.THEME, "Noël") == "Noël"


def test_add_writes_files_then_index(lib):
    app, root = lib
    before = (root / "1977/1977 - Noël/a.jpg").stat().st_mtime_ns
    r = apply_tags(
        app.state.db,
        root,
        ids(app, "1977/1977 - Noël/a.jpg", "1977/1977 - Noël/b.jpg"),
        add=[(TagCategory.PERSON, "Paul"), (TagCategory.THEME, "Noël")],
        remove=[],
    )
    assert (r.photos, r.updated, r.failed) == (2, 2, [])
    assert file_tags(root / "1977/1977 - Noël/b.jpg") == (
        ["Noël", "Paul", "Sapin"],
        ["Noël", "Personnes|Paul"],
        ["Noël", "Paul"],
    )
    assert db_tags(app, "1977/1977 - Noël/b.jpg") == [("person", "Paul"), ("theme", "Noël"), ("theme", "Sapin")]
    # L'index suit le fichier modifié : un rescan ne relit rien et garde les tags.
    assert (root / "1977/1977 - Noël/a.jpg").stat().st_mtime_ns != before
    st = Scanner(app.state.db, root, app.state.db and root.parent / "thumbs", make_thumbs=False).scan()
    assert (st.updated, st.added) == (0, 0)
    assert db_tags(app, "1977/1977 - Noël/a.jpg") == [("person", "Paul"), ("theme", "Noël")]
    # Idempotent : réécrire le même tag ne crée pas de doublon.
    apply_tags(app.state.db, root, ids(app, "1977/1977 - Noël/a.jpg"), add=[(TagCategory.THEME, "Noël")], remove=[])
    assert file_tags(root / "1977/1977 - Noël/a.jpg")[0] == ["Noël", "Paul"]


def test_remove_and_orphans(lib):
    app, root = lib
    apply_tags(app.state.db, root, ids(app, "1980/d.jpg"), add=[(TagCategory.PLACE, "Bretagne")], remove=[])
    apply_tags(app.state.db, root, ids(app, "1980/d.jpg"), add=[], remove=[(TagCategory.PLACE, "Bretagne")])
    assert file_tags(root / "1980/d.jpg") == ([], [], [])
    with app.state.db.session() as s:
        assert s.scalar(select(Tag).where(Tag.name == "Bretagne")) is None  # tag orphelin retiré


def test_sidecars(lib):
    app, root = lib
    jpeg_before = (root / "1980/e.jpg").read_bytes()
    raw_before = (root / "1980/f.dng").read_bytes()
    r = apply_tags(
        app.state.db, root, ids(app, "1980/e.jpg", "1980/f.dng"), add=[(TagCategory.THEME, "Mer")], remove=[]
    )
    assert r.updated == 2
    assert (root / "1980/e.jpg").read_bytes() == jpeg_before  # écrit dans e.xmp
    assert file_tags(root / "1980/e.xmp")[0] == ["Mer", "Plage"]
    assert (root / "1980/f.dng").read_bytes() == raw_before  # RAW intact
    assert file_tags(root / "1980/f.xmp")[0] == ["Mer"]
    assert db_tags(app, "1980/f.dng") == [("theme", "Mer")]
    st = Scanner(app.state.db, root, root.parent / "thumbs", make_thumbs=False).scan()
    assert st.updated == 0 and db_tags(app, "1980/e.jpg") == [("theme", "Mer"), ("theme", "Plage")]


def test_missing_file_reported(lib):
    app, root = lib
    (root / "1980/d.jpg").unlink()
    r = apply_tags(app.state.db, root, ids(app, "1980/d.jpg"), add=[(TagCategory.THEME, "X")], remove=[])
    assert r.updated == 0 and r.failed[0]["error"] == "fichier absent de la bibliothèque"


# --- API ---------------------------------------------------------------------------------------------------------


def uid(app, rel):
    with app.state.db.session() as s:
        return s.scalar(select(Photo.uid).where(Photo.rel_path == rel))


def folder_id(app, rel):
    c = TestClient(app)
    return next(f["id"] for f in c.get("/api/library/folders").json() if f["rel_path"] == rel)


def test_api_apply_to_selection_and_folder(lib):
    app, root = lib
    c = TestClient(app)
    r = c.post(
        "/api/library/tags/apply",
        json={"uids": [uid(app, "1980/d.jpg")], "add": [{"name": "Paul", "category": "person"}]},
    )
    assert r.json() == {"photos": 1, "updated": 1, "failed": []}

    noel = folder_id(app, "1977/1977 - Noël")
    r = c.post("/api/library/tags/apply", json={"folder": noel, "add": [{"name": "Famille"}]})
    assert r.json()["updated"] == 3  # sous-dossier « Matin » compris
    assert file_tags(root / "1977/1977 - Noël/Matin/c.jpg")[0] == ["Famille"]
    found = c.get("/api/library/search", params={"q": "famille"}).json()["items"]
    assert len(found) == 3

    assert c.post("/api/library/tags/apply", json={"folder": noel}).status_code == 422  # rien à faire
    assert c.post("/api/library/tags/apply", json={"add": [{"name": "X"}]}).status_code == 422  # ni photos ni dossier
    bad = {"folder": noel, "add": [{"name": "a|b"}]}
    assert c.post("/api/library/tags/apply", json=bad).status_code == 422
    unknown = {"uids": ["0000000000000000"], "add": [{"name": "X"}]}
    assert c.post("/api/library/tags/apply", json=unknown).status_code == 404


def test_api_folder_detail(lib):
    app, root = lib
    c = TestClient(app)
    noel = folder_id(app, "1977/1977 - Noël")
    c.post("/api/library/tags/apply", json={"folder": noel, "add": [{"name": "Famille"}]})
    d = c.get(f"/api/library/folders/{noel}").json()
    assert [b["name"] for b in d["breadcrumb"]] == ["", "1977"]
    assert (d["name"], d["count"], d["total"]) == ("1977 - Noël", 2, 3)
    assert [(ch["name"], ch["total"], len(ch["cover"])) for ch in d["children"]] == [("Matin", 1, 1)]
    assert [(t["name"], t["count"]) for t in d["tags"]] == [("Famille", 3), ("Sapin", 1)]
    assert d["first"] == {"taken_at": "1977-01-01T00:00:00", "precision": "year"}  # datées par le dossier
    assert d["last"] == {"taken_at": "1977-12-24T20:00:00", "precision": "time"}
    assert c.get("/api/library/folders/9999").status_code == 404


def test_sort_by_name_paginates(lib):
    app, _ = lib
    c = TestClient(app)
    seen, cursor = [], None
    while True:
        page = c.get(
            "/api/library/photos", params={"sort": "name", "limit": 2, **({"cursor": cursor} if cursor else {})}
        )
        body = page.json()
        seen += [p["uid"] for p in body["items"]]
        cursor = body["next"]
        if not cursor:
            break
    with app.state.db.session() as s:
        expected = list(s.scalars(select(Photo.uid).order_by(Photo.rel_path)))
    assert seen == expected
