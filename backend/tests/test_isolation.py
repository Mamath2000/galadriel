"""Étanchéité (homelab#459) : deux instances jumelles, toutes les routes de l'API parcourues avec la session de l'une et
les identifiants de l'autre.

Les deux ont les mêmes dossiers, les mêmes noms de fichiers et les mêmes numéros en base : une route qui se tromperait
d'instance trouverait quelque chose à répondre. Seuls les textes (« secret-alpha », « secret-beta ») et les images les
distinguent. Les routes viennent de l'application elle-même : une nouvelle route est parcourue sans rien ajouter ici
(un corps valide dans `BODIES` la fait seulement aller plus loin qu'un 422).
"""

from __future__ import annotations

import hashlib
import re
import sqlite3
import subprocess
from pathlib import Path

import pytest
from conftest import authed, front_operations, instance_operations, make_instance, operations, served
from fastapi.testclient import TestClient
from PIL import Image

from app.atelier.inbox import lot_id
from app.auth.policy import ROUTES
from app.config import Settings
from app.db.core import User
from app.mail.queue import set_enabled
from app.main import create_app

A, B = "alpha", "beta"
COLORS = {A: (200, 30, 30), B: (30, 30, 200)}
REL = "2001/Noël/a.jpg"
# Écritures non rejouées : la connexion, et l'ouverture d'un lien secret, seul passage voulu d'une instance à l'autre
# (test_a_secret_link_opens_its_own_instance_whoever_is_connected).
SKIP = {
    ("POST", "/api/auth/logout"),
    ("POST", "/api/auth/login"),
    ("POST", "/api/account/password"),
    ("POST", "/api/auth/forgot"),
    ("POST", "/api/auth/link"),
    ("POST", "/api/auth/link/password"),
    ("POST", "/api/shared/open"),
}


def secret(name: str) -> str:
    return f"secret-{name}"


def jpeg(path: Path, name: str, shade: int = 0) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    r, g, b = COLORS[name]
    Image.new("RGB", (1600, 1200), (r, g + shade, b)).save(path, "JPEG")


def fill(app, name: str) -> dict:
    """Peuple une instance, toujours dans le même ordre, et rend les valeurs des paramètres de ses routes."""
    inst, admin = served(app, name).instance, authed(app, "admin", f"admin-{name}", instance=name)
    viewer = authed(app, "viewer", f"viewer-{name}", instance=name)
    paths, mark = inst.paths, secret(name)
    with app.state.core.session() as s:  # une adresse : les écritures qui envoient un e-mail doivent aboutir
        s.query(User).filter(User.username == f"viewer-{name}").one().email = f"viewer@{name}.example"
    for i, rel in enumerate((REL, "2001/Noël/b.jpg", "2002/Été/c.jpg")):
        jpeg(paths.library / rel, name, i)
        subprocess.run(
            ["exiftool", "-q", "-overwrite_original", f"-ImageDescription={mark} {i}", f"-Subject={mark}",
             "-DateTimeOriginal=2001:12:25 10:00:00", str(paths.library / rel)],
            check=True,
        )  # fmt: skip
    assert inst.scanner().scan().complete
    users = {u["username"]: u["id"] for u in admin.get("/api/users").json()}
    folders = {f["rel_path"]: f["id"] for f in admin.get("/api/library/folders").json()}
    tag = next(t["id"] for t in admin.get("/api/library/tags").json() if t["name"] == mark)
    uid = admin.get("/api/library/photos").json()["items"][0]["uid"]

    def ok(r):
        assert r.status_code < 300, (r.request.url, r.text)
        return r.json() if r.content else None

    album = ok(admin.post("/api/library/albums", json={"name": mark, "tags": [tag]}))
    ok(admin.put(f"/api/users/{users[f'viewer-{name}']}/scope", json={"folders": [folders[""]], "tags": []}))
    share = ok(
        admin.post(
            "/api/shares",
            json={"name": mark, "folders": [folders[""]], "users": [users[f"viewer-{name}"]], "allow_download": True,
                  "secret": {}},
        )
    )  # fmt: skip
    op = ok(
        admin.post("/api/library/ops", json={"kind": "create_folder", "parent": folders["2001"], "name": f"{mark}-op"})
    )
    # atelier : un lot ouvert (mêmes noms des deux côtés), un groupe, et un lot en attente dans la boîte d'arrivée
    inst.inbox.stable_seconds = 0
    jpeg(paths.inbox / "lot" / "x.jpg", name)
    jpeg(paths.inbox / "lot" / "y.jpg", name, 9)
    ok(admin.post(f"/api/atelier/inbox/{admin.get('/api/atelier/inbox').json()[0]['id']}/open", json={}))
    lid = lot_id("lot")
    pids = [p["id"] for p in admin.get(f"/api/atelier/lots/{lid}").json()["photos"]]
    for pid in pids:
        body = {"description": mark, "place": mark, "geo": {"lat": 47.5, "lon": -3.1}, "state": "checked"}
        ok(admin.patch(f"/api/atelier/photos/{pid}", json=body))
    group = ok(admin.post("/api/atelier/groups", json={"date": "1987", "label": mark}))
    ok(admin.post(f"/api/atelier/groups/{group['id']}/photos", json={"ids": pids}))
    jpeg(paths.inbox / "attente" / "z.jpg", name)
    waiting = admin.get("/api/atelier/inbox").json()[0]["id"]
    return {
        "name": name,
        "instance": inst,
        "admin": admin,
        "viewer": viewer,
        "share": share,
        "pids": pids,
        "users": users,
        "folders": folders,
        "tag": tag,
        "params": {
            "share_id": share["id"],
            "uid": uid,
            "size": 320,
            "year": 2001,
            "folder_id": folders["2001"],
            "album_id": album["id"],
            "user_id": users[f"viewer-{name}"],
            "op_id": op["id"],
            "lot_id": waiting,
            "lid": lid,
            "gid": group["id"],
            "session_id": admin.get("/api/account/sessions").json()[0]["id"],
        },
    }


@pytest.fixture
def twins(tmp_path):
    settings = Settings(data=tmp_path / "data")
    make_instance(settings, A)
    make_instance(settings, B)
    app = create_app(settings)
    set_enabled(app.state.core, True)
    a, b = fill(app, A), fill(app, B)
    # des jumelles : même photo, même dossier, même album, même lot… d'où l'intérêt du test
    for key in ("uid", "folder_id", "album_id", "lid", "lot_id"):
        assert a["params"][key] == b["params"][key], key
    yield app, a, b
    app.state.hub.dispose()


def url_of(pattern: str, world: dict) -> str:
    params = dict(world["params"])
    if pattern.startswith("/api/atelier/photos/"):
        params["uid"] = world["pids"][0]
    return re.sub(r"\{(\w+)\}", lambda m: str(params[m.group(1)]), pattern) + (
        f"?q={secret(world['name'])}" if pattern.endswith("/search") else ""
    )


def gets(app) -> list[str]:
    return sorted(p for m, p in operations(app, A) if m == "GET")


def test_nothing_of_an_instance_is_read_from_another(twins):
    """Chaque lecture, avec les identifiants d'alpha : beta n'obtient jamais un texte ni une image d'alpha."""
    app, a, b = twins
    texts, images = [], []
    for pattern in gets(app):
        url = url_of(pattern, a)
        own = a["admin"].get(url)
        for who in ("admin", "viewer"):
            other = b[who].get(url)
            assert secret(A) not in other.text.replace(f"?q={secret(A)}", ""), (who, url)
            if own.status_code == 200 and own.headers["content-type"].startswith("image/"):
                assert other.content != own.content, (who, url)
        if own.status_code == 200 and own.headers["content-type"].startswith("image/"):
            images.append(pattern)
        elif secret(A) in own.text:
            texts.append(pattern)
        if pattern.startswith("/api/shared/"):  # le partage d'alpha reste le sien, beta n'y entre pas
            assert b["admin"].get(url).status_code == 401, url
            assert own.status_code == 200, (url, own.text)
    # le test mord : alpha, elle, lit bien ses textes et ses images par ces mêmes adresses
    assert len(texts) >= 20 and len(images) >= 8, (texts, images)


def test_the_browser_cache_is_not_shared_between_sessions(twins):
    """Même adresse, deux photos : la réponse gardée par le navigateur ne vaut que pour la session qui l'a demandée."""
    app, a, b = twins
    for tail in ("thumb/320", "image"):
        url = f"/api/library/photos/{a['params']['uid']}/{tail}"
        one, two = a["admin"].get(url), b["admin"].get(url)
        assert one.status_code == two.status_code == 200 and one.content != two.content
        assert one.headers["vary"] == two.headers["vary"] == "Cookie"


def bodies(w: dict) -> dict[tuple[str, str], dict]:
    """Des corps valides, avec les identifiants de `w` : les écritures doivent aboutir, pas s'arrêter à un 422."""
    uid, folders, tag, pids = w["params"]["uid"], w["folders"], w["tag"], w["pids"]
    scope = {"folders": [folders[""]], "tags": [tag]}
    op = {"kind": "rename_folder", "folder": folders["2002"], "name": "Renommé"}
    return {
        ("POST", "/api/library/albums"): {"name": "intrus", "tags": [tag]},
        ("POST", "/api/library/albums/preview"): {"tags": [tag]},
        ("PUT", "/api/library/albums/{album_id}"): {"name": "intrus renommé", "tags": [tag]},
        ("POST", "/api/library/tags/apply"): {"uids": [uid], "add": [{"name": "intrus"}]},
        ("POST", "/api/library/edit"): {"uids": [uid], "place": "intrus"},
        ("PATCH", "/api/library/photos/{uid}"): {"description": "intrus", "rotate": 90},
        ("POST", "/api/library/ops"): op,
        ("POST", "/api/library/ops/preview"): op,
        ("POST", "/api/shares"): {"name": "intrus", **scope},
        ("POST", "/api/shares/preview"): scope,
        ("PATCH", "/api/shares/{share_id}"): {"name": "intrus"},
        ("POST", "/api/shares/{share_id}/secret"): {},
        ("POST", "/api/users"): {"username": "intrus", "profile": "viewer"},
        ("PATCH", "/api/users/{user_id}"): {"name": "intrus"},
        ("PUT", "/api/users/{user_id}/scope"): scope,
        ("POST", "/api/atelier/execute"): {"groups": None},
        ("POST", "/api/atelier/groups"): {"date": "1990", "label": "intrus"},
        ("PATCH", "/api/atelier/groups/{gid}"): {"label": "intrus"},
        ("POST", "/api/atelier/groups/{gid}/photos"): {"ids": pids},
        ("POST", "/api/atelier/groups/{gid}/photos/remove"): {"ids": pids[:1]},
        ("PUT", "/api/atelier/groups/{gid}/order"): {"ids": pids[1:]},  # après le retrait de la première
        ("PUT", "/api/atelier/lots/{lid}/order"): {"ids": pids[::-1]},
        ("PUT", "/api/atelier/lots/{lid}/kind"): {"kind": "phone"},
        ("PATCH", "/api/atelier/photos/{uid}"): {"place": "intrus", "geo": {"lat": 1.0, "lon": 1.0}},
        ("POST", "/api/atelier/inbox/{lot_id}/open"): {},
    }


def snapshot(app, world: dict) -> dict:
    """Tout ce qui appartient à une instance : ses fichiers, le contenu de sa base, ses comptes et leurs sessions."""
    inst, name = world["instance"], world["name"]
    files = {
        str(p.relative_to(inst.paths.state.parent)): hashlib.sha256(p.read_bytes()).hexdigest()
        for p in sorted(inst.paths.state.parent.rglob("*"))
        if p.is_file() and not p.name.startswith("galadriel.")  # la base est comparée par son contenu
    }
    with sqlite3.connect(inst.paths.database) as c:
        rows = list(c.iterdump())
    with sqlite3.connect(app.state.hub.settings.core_db) as c:
        users = c.execute('SELECT * FROM "user" WHERE instance_id = ? ORDER BY id', (name,)).fetchall()
        sessions = c.execute(
            'SELECT id FROM auth_session WHERE user_id IN (SELECT id FROM "user" WHERE instance_id = ?) ORDER BY id',
            (name,),
        ).fetchall()
        mails = c.execute("SELECT * FROM mail WHERE instance_id = ? ORDER BY id", (name,)).fetchall()
    return {"files": files, "rows": rows, "users": users, "sessions": sessions, "mails": mails}


@pytest.mark.parametrize("ids_of", [A, B])
def test_no_write_reaches_another_instance(twins, ids_of):
    """Chaque écriture jouée par beta, avec les identifiants d'alpha puis les siens : rien ne bouge chez alpha."""
    app, a, b = twins
    target = a if ids_of == A else b
    before_a, before_b = snapshot(app, a), snapshot(app, b)
    payloads, done = bodies(target), []
    # à la fin : l'exécution du plan, les suppressions (le lien d'un partage avant le partage), la session
    last = {("DELETE", "/api/account/sessions/{session_id}"): 3, ("POST", "/api/atelier/execute"): 1}
    writes = sorted(
        (op for op in operations(app, B) - SKIP if op[0] != "GET"),
        key=lambda op: (last.get(op, 2 if op[0] == "DELETE" else 0), -len(op[1]) if op[0] == "DELETE" else 0, op),
    )
    for op in writes:
        method, pattern = op
        r = b["admin"].request(method, url_of(pattern, target), json=payloads.get(op, {}))
        assert secret(A) not in r.text, op
        if r.status_code < 300:
            done.append(op)
        b["instance"].plan_run.wait(60)
        b["instance"].scan_job.wait(60)
    assert snapshot(app, a) == before_a
    # le test mord : avec ses propres identifiants, beta réussit toutes ces écritures (son groupe, exporté, n'existe
    # plus au moment de le supprimer)
    assert snapshot(app, b) != before_b
    if ids_of == B:
        assert set(writes) - set(done) == {("DELETE", "/api/atelier/groups/{gid}")}
    else:
        assert len(done) >= 15, done


def test_accounts_shares_and_sessions_of_another_instance_do_not_exist(twins):
    app, a, b = twins
    admin, share, user = b["admin"], a["params"]["share_id"], a["params"]["user_id"]
    for method, url in (
        ("GET", f"/api/shares/{share}"),
        ("DELETE", f"/api/shares/{share}"),
        ("DELETE", f"/api/users/{user}"),
        ("POST", f"/api/users/{user}/reset-password"),
        ("POST", f"/api/users/{user}/send-link"),
        ("GET", f"/api/users/{user}/scope"),
        ("DELETE", f"/api/account/sessions/{a['params']['session_id']}"),
    ):
        assert admin.request(method, url).status_code == 404, url
    body = {"name": "x", "folders": [b["folders"][""]], "users": [user]}
    assert admin.post("/api/shares", json=body).status_code == 422  # le partage entre instances : homelab#461


def test_a_secret_link_opens_its_own_instance_whoever_is_connected(twins):
    """Un compte de beta, connecté, ouvre le lien d'alpha : il voit ce partage-là, et toujours rien d'autre d'alpha."""
    app, a, b = twins
    sid = a["params"]["share_id"]
    for client in (TestClient(app), b["admin"]):
        assert client.get(f"/api/shared/{sid}/photos").status_code == 401
        r = client.post("/api/shared/open", json={"token": a["share"]["link_token"]})
        assert r.status_code == 200 and r.json()["id"] == sid and r.json()["name"] == secret(A)
        image = client.get(f"/api/shared/{sid}/photos/{a['params']['uid']}/image")
        assert image.content == (a["instance"].paths.library / REL).read_bytes()
        assert client.get(f"/api/shares/{sid}").status_code in (401, 404)
    own = b["admin"].get(f"/api/library/photos/{a['params']['uid']}/image")
    assert own.content == (b["instance"].paths.library / REL).read_bytes()


def test_every_route_is_really_visited(twins):
    """Aucune route d'instance ne manque à l'appel : mêmes routes des deux côtés, toutes classées."""
    app, _, _ = twins
    assert instance_operations(app, A) == instance_operations(app, B)
    assert operations(app, A) == set(ROUTES)
    assert SKIP <= front_operations(app)  # aucune route d'une instance n'est sautée
