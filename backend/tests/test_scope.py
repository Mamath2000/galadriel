"""Périmètres de visibilité des viewers (homelab#417) : aucun accès hors périmètre, même en devinant une adresse."""

from pathlib import PurePosixPath

import pytest
from conftest import authed, inst
from PIL import Image

from app.db.models import Album, AlbumMatch, DateSource, Folder, Photo, PhotoTag, Tag, TagCategory
from app.library import thumbs
from app.main import create_app
from app.service import photo_id

A, SUB, B = "2001/Alpha", "2001/Alpha/Sous", "2002/Beta"


@pytest.fixture
def world(paths, settings):
    """Quatre dossiers (racine, Alpha et son sous-dossier, Beta) et des photos taguées « famille » ou « secret »."""
    paths.library.mkdir(parents=True, exist_ok=True)
    app = create_app(settings)
    db = inst(app).db
    ids: dict[str, int] = {}
    with db.session() as s:
        root = Folder(rel_path="", name="")
        s.add(root)
        s.flush()
        folders = {}
        parent = {"2001": root, "2002": root}
        for rel in ("2001", "2002", A, SUB, B):
            par = parent.get(rel) or folders[rel.rsplit("/", 1)[0]]
            f = Folder(rel_path=rel, name=rel.rsplit("/", 1)[-1], parent_id=par.id)
            s.add(f)
            s.flush()
            folders[rel] = f
            ids[f"folder:{rel}"] = f.id
        ids["folder:"] = root.id
        famille = Tag(category=TagCategory.THEME, name="famille")
        secret = Tag(category=TagCategory.THEME, name="secret")
        s.add_all([famille, secret])
        s.flush()
        ids["tag:famille"], ids["tag:secret"] = famille.id, secret.id

        def add(rel, folder, tag=None):
            p = Photo(
                uid=photo_id(PurePosixPath(rel)),
                rel_path=rel,
                folder_id=folders[folder].id,
                size=1,
                mtime_ns=1,
                search_text=rel.lower(),
                lat=47.5,
                lon=-3.1,
            )
            p.set_date(None, None, DateSource.UNKNOWN)
            s.add(p)
            s.flush()
            if tag:
                s.add(PhotoTag(photo_id=p.id, tag_id=ids[f"tag:{tag}"]))
            ids[f"photo:{rel}"] = p.id
            return p

        add(f"{A}/a1.jpg", A, "famille")
        add(f"{A}/a2.jpg", A)
        add(f"{SUB}/s1.jpg", SUB)
        add(f"{B}/b1.jpg", B, "famille")  # dans Beta, mais tagué famille
        add(f"{B}/b2.jpg", B, "secret")
        add(f"{B}/b3.jpg", B)
    uids = {k.split(":", 1)[1]: photo_id(PurePosixPath(k.split(":", 1)[1])) for k in ids if k.startswith("photo:")}
    for uid in uids.values():  # miniatures présentes : un refus vient du périmètre, pas d'un fichier absent
        thumbs.thumb_path(paths.thumbs, uid, 320).parent.mkdir(parents=True, exist_ok=True)
        Image.new("RGB", (8, 8)).save(thumbs.thumb_path(paths.thumbs, uid, 320), "WEBP")
    return app, ids, uids, settings


def scoped(world, folders=(), tags=()):
    app, ids, uids, settings = world
    admin = authed(app)
    viewer = authed(app, "viewer", "claire")
    claire = next(u["id"] for u in admin.get("/api/users").json() if u["username"] == "claire")
    body = {"folders": [ids[f"folder:{f}"] for f in folders], "tags": [ids[f"tag:{t}"] for t in tags]}
    assert admin.put(f"/api/users/{claire}/scope", json=body).status_code == 200
    return admin, viewer, uids, ids


def names(client, **params):
    items = []
    cursor = None
    while True:
        r = client.get("/api/library/photos", params={**params, **({"cursor": cursor} if cursor else {})}).json()
        items += [i["name"] for i in r["items"]]
        cursor = r["next"]
        if not cursor:
            return sorted(items)


def test_a_viewer_without_scope_sees_nothing(world):
    admin, viewer, uids, ids = scoped(world)
    assert viewer.get("/api/library/summary").json()["total"] == 0
    assert names(viewer) == []
    assert viewer.get("/api/library/folders").json() == []
    assert viewer.get("/api/library/years").json() == []
    assert viewer.get("/api/library/tags").json() == []
    assert viewer.get("/api/library/albums").json() == []
    for uid in uids.values():  # même en devinant un identifiant
        assert viewer.get(f"/api/library/photos/{uid}").status_code == 404
        assert viewer.get(f"/api/library/photos/{uid}/thumb/320").status_code == 404
        assert viewer.get(f"/api/library/photos/{uid}/image").status_code == 404
        assert viewer.get(f"/api/library/photos/{uid}/original").status_code == 403
    assert viewer.get("/api/account/scope").json() == {"restricted": True, "visible": 0}


def test_a_folder_scope_includes_its_subfolders_only(world):
    admin, viewer, uids, ids = scoped(world, folders=[A])
    assert names(viewer) == ["a1.jpg", "a2.jpg", "s1.jpg"]
    assert viewer.get("/api/library/summary").json()["total"] == 3
    shown = {f["rel_path"]: f["total"] for f in viewer.get("/api/library/folders").json()}
    assert shown == {"": 3, "2001": 3, A: 3, SUB: 1}  # les parents servent de chemin ; Beta n'existe pas pour lui
    assert viewer.get(f"/api/library/folders/{ids['folder:' + B]}").status_code == 404
    assert viewer.get("/api/library/photos", params={"folder": ids["folder:" + B]}).status_code == 404
    assert viewer.get("/api/library/photos", params={"folder": ids["folder:" + B], "direct": True}).status_code == 404
    detail = viewer.get(f"/api/library/folders/{ids['folder:' + A]}").json()
    assert detail["total"] == 3 and [c["name"] for c in detail["children"]] == ["Sous"]
    assert detail["tags"] == [{"id": ids["tag:famille"], "name": "famille", "category": "theme", "count": 1}]
    for rel in ("b1.jpg", "b2.jpg", "b3.jpg"):
        uid = uids[f"{B}/{rel}"]
        assert viewer.get(f"/api/library/photos/{uid}").status_code == 404
        assert viewer.get(f"/api/library/photos/{uid}/thumb/320").status_code == 404
    assert viewer.get(f"/api/library/photos/{uids[A + '/a1.jpg']}/thumb/320").status_code == 200
    assert viewer.get(f"/api/library/photos/{uids[A + '/a1.jpg']}").status_code == 200


def test_a_tag_scope_reaches_photos_in_any_folder(world):
    admin, viewer, uids, ids = scoped(world, tags=["famille"])
    assert names(viewer) == ["a1.jpg", "b1.jpg"]
    shown = {f["rel_path"] for f in viewer.get("/api/library/folders").json()}
    assert shown == {"", "2001", A, "2002", B}
    assert names(viewer, folder=ids["folder:" + B]) == ["b1.jpg"]  # Beta : seulement la photo taguée
    tags = viewer.get("/api/library/tags").json()
    assert [(t["name"], t["count"]) for t in tags] == [("famille", 2)]  # « secret » n'existe pas pour lui
    assert viewer.get(f"/api/library/photos/{uids[B + '/b2.jpg']}").status_code == 404


def test_folders_and_tags_add_up(world):
    admin, viewer, uids, ids = scoped(world, folders=[SUB], tags=["secret"])
    assert names(viewer) == ["b2.jpg", "s1.jpg"]
    assert viewer.get("/api/account/scope").json() == {"restricted": True, "visible": 2}


def test_search_and_suggestions_do_not_leak(world):
    admin, viewer, uids, ids = scoped(world, folders=[A])
    r = viewer.get("/api/library/search", params={"q": "b1"}).json()
    assert r["items"] == []
    r = viewer.get("/api/library/search", params={"q": "beta"}).json()
    assert r["items"] == [] and r["suggestions"]["folders"] == []
    r = viewer.get("/api/library/search", params={"q": "secret"}).json()
    assert r["items"] == [] and r["suggestions"]["tags"] == []
    r = viewer.get("/api/library/search", params={"q": "alpha"}).json()
    assert len(r["items"]) == 3  # le chemin « alpha » : ses propres photos seulement
    assert all(f["rel_path"].startswith("2001") for f in r["suggestions"]["folders"])


def test_albums_are_filtered_and_their_tags_too(world):
    app, ids, uids, settings = world
    with inst(app).db.session() as s:
        s.add(Album(name="Secret", match=AlbumMatch.ANY, tags=[s.get(Tag, ids["tag:secret"])]))
        both = Album(
            name="Famille et secret",
            match=AlbumMatch.ANY,
            tags=[s.get(Tag, i) for i in (ids["tag:famille"], ids["tag:secret"])],
        )
        s.add(both)
    admin, viewer, uids, ids = scoped(world, folders=[A])
    got = viewer.get("/api/library/albums").json()
    assert [a["name"] for a in got] == ["Famille et secret"]
    assert [t["name"] for t in got[0]["tags"]] == ["famille"]  # la règle ne nomme pas un tag qu'il ne voit pas
    assert got[0]["count"] == 1
    hidden = next(a["id"] for a in admin.get("/api/library/albums").json() if a["name"] == "Secret")
    assert viewer.get(f"/api/library/albums/{hidden}").status_code == 404
    assert viewer.get("/api/library/photos", params={"album": hidden}).json()["items"] == []
    assert viewer.get("/api/library/summary").json()["albums"] == [{"id": got[0]["id"], "name": "Famille et secret"}]


def test_years_and_months_count_only_visible_photos(world):
    app, ids, uids, settings = world
    with inst(app).db.session() as s:
        from datetime import datetime

        from app.db.models import DatePrecision

        for rel, when in ((f"{A}/a1.jpg", datetime(1990, 7, 14)), (f"{B}/b3.jpg", datetime(1990, 7, 15))):
            p = s.query(Photo).filter(Photo.rel_path == rel).one()
            p.set_date(when, DatePrecision.DAY, DateSource.MANUAL)
    admin, viewer, uids, ids = scoped(world, folders=[A])
    years = viewer.get("/api/library/years").json()
    assert [(y["year"], y["count"]) for y in years] == [(1990, 1)]
    assert admin.get("/api/library/years").json()[0]["count"] == 2
    assert viewer.get("/api/library/years/1990").json()["count"] == 1
    assert viewer.get("/api/library/years/1991").status_code == 404


def test_the_scope_is_applied_at_once_and_only_admins_set_it(world):
    admin, viewer, uids, ids = scoped(world, folders=[A])
    assert len(names(viewer)) == 3
    claire = next(u["id"] for u in admin.get("/api/users").json() if u["username"] == "claire")
    admin.put(f"/api/users/{claire}/scope", json={"folders": [], "tags": []})
    assert names(viewer) == []  # même cookie, tout de suite
    assert viewer.put(f"/api/users/{claire}/scope", json={"folders": [ids["folder:"]], "tags": []}).status_code == 403
    assert viewer.get(f"/api/users/{claire}/scope").status_code == 403
    assert admin.put(f"/api/users/{claire}/scope", json={"folders": [99999], "tags": []}).status_code == 422
    assert admin.put(f"/api/users/{claire}/scope", json={"folders": [], "tags": [99999]}).status_code == 422
    me = next(u["id"] for u in admin.get("/api/users").json() if u["username"] == "test-admin")
    assert admin.put(f"/api/users/{me}/scope", json={"folders": [], "tags": []}).status_code == 409
    assert admin.put("/api/users/99999/scope", json={"folders": [], "tags": []}).status_code == 404


def test_the_root_folder_opens_everything_and_admins_see_all(world):
    admin, viewer, uids, ids = scoped(world, folders=[""])
    assert len(names(viewer)) == 6
    assert len(names(admin)) == 6 and admin.get("/api/account/scope").json() == {"restricted": False, "visible": None}


def test_a_scope_follows_the_folder_it_names(world):
    admin, viewer, uids, ids = scoped(world, folders=[A])
    app = world[0]
    with inst(app).db.session() as s:
        for p in s.query(Photo).filter(Photo.folder_id == ids["folder:" + SUB]):
            s.delete(p)
        s.delete(s.get(Folder, ids["folder:" + A]))  # le dossier disparaît : le périmètre ne s'élargit pas
        s.flush()
    claire = next(u["id"] for u in admin.get("/api/users").json() if u["username"] == "claire")
    assert admin.get(f"/api/users/{claire}/scope").json()["folders"] == []
    assert names(viewer) == []


def test_viewers_do_not_see_scan_figures(world):
    admin, viewer, uids, ids = scoped(world, folders=[A])
    assert set(viewer.get("/api/library/scan").json()) == {"running"}
    assert "running" in admin.get("/api/library/scan").json()
