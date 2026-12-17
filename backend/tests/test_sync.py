"""Synchro du téléphone activable par instance (homelab#471) : état voulu et demandes côté instance, application par
la console sur un faux Syncthing qui reproduit les comportements vérifiés dans le code de Syncthing 2.x."""

from __future__ import annotations

import copy
from pathlib import Path

import pytest
from conftest import authed, inst
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.console.managers import COOKIE as MANAGER_COOKIE
from app.db.core import Mail, Manager, SyncFolder, SyncRequest, SyncRequestStatus, User, UserProfile
from app.mail.queue import set_enabled
from app.mail.templates import SYNC_DEVICE
from app.main import create_app
from app.sync.device_id import canonical
from app.sync.syncthing import KeyRefused, SyncthingSettings, Unavailable
from app.sync.worker import Reconciler

SERVER = "P56IOI7-MZJNU2Y-IQGDREY-DM2MGTI-MGL3BXN-PQ6W5BM-TBBZ4TJ-XZWICQ2"
PHONE = "AIR6LPZ-7K4PTTV-UXQSMUU-CPQ5YWH-OEDFIIQ-JUG777G-2YQXXR5-YD6AWQR"
OTHER = "MFZWI3D-BONSGYC-YLTMRWG-C43ENR5-QXGZDMM-FZWI3DP-BONSGYY-LTMRWAD"


def test_device_ids_are_canonical():
    for d in (SERVER, PHONE, OTHER):
        assert canonical(d) == d


class FakeSyncthing:
    """L'API REST, en mémoire. Comme Syncthing : un POST part des valeurs par défaut puis applique le corps ; à la
    préparation, un appareil d'un dossier qui n'est pas déclaré disparaît sans erreur, et le serveur s'y ajoute."""

    def __init__(self, data: Path, mounted: bool = True):
        self.data, self.mounted = data, mounted
        self.folders: dict[str, dict] = {}
        self.devices: dict[str, dict] = {SERVER: {"deviceID": SERVER, "name": "serveur"}}
        self.options = {"natEnabled": True}
        self.calls: list[tuple[str, str]] = []
        self.down = self.bad_key = False

    def request(self, method, path, body=None, **params):
        if self.down:
            raise Unavailable("injoignable")
        if self.bad_key:
            raise KeyRefused("clé refusée")
        if method != "GET":
            self.calls.append((method, path))
        if path == "/rest/system/status":
            return {"myID": SERVER}
        if path == "/rest/system/version":
            return {"version": "v2.2.0"}
        if path == "/rest/system/browse":
            current = params["current"]
            host = self.data / "inbox" / Path(current).relative_to("/var/syncthing/inbox")
            return [current + "/"] if self.mounted and host.is_dir() else []
        if path == "/rest/config/options":
            self.options.update(body)
            return None
        if path == "/rest/config/devices":
            if method == "GET":
                return copy.deepcopy(list(self.devices.values()))
            self.devices[body["deviceID"]] = {"addresses": ["dynamic"], **body}
            self._prepare()
            return None
        if path == "/rest/config/folders":
            if method == "GET":
                return copy.deepcopy(list(self.folders.values()))
            folder = {"type": "sendreceive", "rescanIntervalS": 3600, **copy.deepcopy(body)}
            self.folders[folder["id"]] = folder  # l'ID du corps fait foi
            self._prepare()
            return None
        if path.startswith("/rest/config/folders/") and method == "DELETE":
            self.folders.pop(path.rsplit("/", 1)[1], None)
            return None
        if path.startswith("/rest/config/devices/") and method == "DELETE":
            self.devices.pop(path.rsplit("/", 1)[1], None)
            self._prepare()
            return None
        raise AssertionError(f"appel inattendu {method} {path}")

    def _prepare(self):
        for f in self.folders.values():
            devs = [d for d in f.get("devices", []) if d["deviceID"] in self.devices]
            if SERVER not in {d["deviceID"] for d in devs}:
                devs.append({"deviceID": SERVER})
            f["devices"] = devs

    get = lambda self, path, **p: self.request("GET", path, **p)  # noqa: E731
    post = lambda self, path, body: self.request("POST", path, body)  # noqa: E731
    patch = lambda self, path, body: self.request("PATCH", path, body)  # noqa: E731
    delete = lambda self, path: self.request("DELETE", path)  # noqa: E731


@pytest.fixture
def world(settings):
    app = create_app(settings)
    set_enabled(app.state.core, True)
    st = FakeSyncthing(settings.data)
    sync = Reconciler(app.state.core, settings.data, SyncthingSettings("http://syncthing:8384", "clé"), client=st)
    owner, operator, reader = authed(app), authed(app, "operator"), authed(app, "reader")
    with app.state.core.session() as s:
        for u in s.scalars(select(User)):
            u.email = f"{u.username}@example.org"
    return app, st, sync, owner, operator, reader


def requests(app) -> list[SyncRequest]:
    with app.state.core.session() as s:
        return list(s.scalars(select(SyncRequest).order_by(SyncRequest.id)))


def test_nothing_can_be_enabled_until_the_console_reached_syncthing(world):
    app, st, sync, owner, *_ = world
    assert owner.get("/api/sync").json()["available"] is False
    assert owner.put("/api/sync", json={"enabled": True}).status_code == 409
    sync.check()
    body = owner.get("/api/sync").json()
    assert body["available"] is True and body["server_device_id"] == SERVER
    assert st.options["natEnabled"] is False


def test_owner_enables_operator_adds_phone_and_console_applies(world):
    app, st, sync, owner, operator, reader = world
    sync.check()
    assert operator.put("/api/sync", json={"enabled": True}).status_code == 403
    assert owner.put("/api/sync", json={"enabled": True}).status_code == 200
    phone = PHONE.lower().replace("-", " ")  # saisie approximative : remise en forme
    r = operator.post("/api/sync/devices", json={"device_id": phone, "name": "Pixel"})
    assert r.status_code == 201, r.text
    (device,) = r.json()["devices"]
    assert device["device_id"] == PHONE and device["mine"]
    r = operator.post(f"/api/sync/devices/{PHONE}/folders", json={"label": "Scans"})
    assert r.status_code == 201, r.text
    (folder,) = r.json()["devices"][0]["folders"]
    assert folder["lot"] == "test-operator - Scans"
    assert reader.get("/api/sync").status_code == 403
    assert len([q for q in requests(app) if q.status is SyncRequestStatus.PENDING]) == 3

    assert sync.run_once() == 3
    fid = folder["folder_id"]
    got = st.folders[fid]
    assert got["type"] == "receiveonly" and got["path"] == "/var/syncthing/inbox/test/test-operator - Scans"
    assert {d["deviceID"] for d in got["devices"]} == {PHONE, SERVER}
    assert st.devices[PHONE]["name"] == "galadriel.test: Pixel" and st.devices[PHONE]["introducer"] is False
    assert (inst(app).paths.inbox / "test-operator - Scans").is_dir()
    assert all(q.status is SyncRequestStatus.DONE for q in requests(app))
    # le propriétaire est prévenu du nouveau téléphone
    with app.state.core.session() as s:
        (mail,) = s.scalars(select(Mail).where(Mail.kind == SYNC_DEVICE))
        assert mail.recipient == "test-owner@example.org" and mail.params["short"] == PHONE[:7]
    # idempotent : un passage complet ne change rien
    st.calls.clear()
    sync.run_once(full=True)
    assert st.calls == []


def test_disabling_removes_folders_and_phone_but_keeps_the_inbox(world):
    app, st, sync, owner, operator, _ = world
    sync.check()
    owner.put("/api/sync", json={"enabled": True})
    operator.post("/api/sync/devices", json={"device_id": PHONE, "name": "Pixel"})
    operator.post(f"/api/sync/devices/{PHONE}/folders", json={"label": "Scans"})
    sync.run_once()
    lot = inst(app).paths.inbox / "test-operator - Scans"
    (lot / "a.jpg").write_bytes(b"scan")
    owner.put("/api/sync", json={"enabled": False})
    sync.run_once()
    assert not [f for f in st.folders if f.startswith("galadriel.")] and PHONE not in st.devices
    assert (lot / "a.jpg").read_bytes() == b"scan"
    assert SERVER in st.devices


def test_the_device_is_declared_before_the_folder(world):
    """Sinon Syncthing retire le téléphone du dossier sans erreur : la console vérifie ce qu'il a gardé."""
    app, st, sync, owner, operator, _ = world
    sync.check()
    owner.put("/api/sync", json={"enabled": True})
    operator.post("/api/sync/devices", json={"device_id": PHONE, "name": "Pixel"})
    operator.post(f"/api/sync/devices/{PHONE}/folders", json={"label": "Scans"})
    real = st.request

    def lose_devices(method, path, body=None, **params):
        if method == "POST" and path == "/rest/config/devices":
            return None  # Syncthing aurait « oublié » l'appareil
        return real(method, path, body, **params)

    st.request = lose_devices
    sync.run_once()
    (q, *_) = requests(app)
    assert q.status is SyncRequestStatus.FAILED and "pas gardé le téléphone" in q.error


def test_a_phone_serves_one_instance_only(world, settings):
    app, st, sync, owner, operator, _ = world
    app.state.hub.registry.create("autre", "Autre")
    other = authed(app, "owner", username="autre-owner", instance="autre")
    assert operator.post("/api/sync/devices", json={"device_id": PHONE}).status_code == 201
    r = other.post("/api/sync/devices", json={"device_id": PHONE})
    assert r.status_code == 409 and r.json()["detail"] == "device_taken"
    assert other.delete(f"/api/sync/devices/{PHONE}").status_code == 404
    bad = PHONE[:-1] + ("A" if PHONE[-1] != "A" else "B")
    assert operator.post("/api/sync/devices", json={"device_id": bad}).status_code == 422
    sync.check()  # l'ID du serveur lui-même est refusé une fois connu
    assert operator.post("/api/sync/devices", json={"device_id": SERVER}).status_code == 422


def test_the_console_does_not_trust_the_table(world):
    """Une ligne forgée (Galadriel compromis) : chemin hors de la boîte, compte lecteur : rien dans Syncthing."""
    app, st, sync, owner, operator, _ = world
    sync.check()
    owner.put("/api/sync", json={"enabled": True})
    operator.post("/api/sync/devices", json={"device_id": PHONE, "name": "Pixel"})
    operator.post(f"/api/sync/devices/{PHONE}/folders", json={"label": "Scans"})
    with app.state.core.session() as s:
        s.scalars(select(SyncFolder)).one().dirname = "../../instances/test/library"
    sync.run_once()
    assert not [f for f in st.folders if f.startswith("galadriel.")]
    assert any(q.status is SyncRequestStatus.FAILED and "nom de dossier refusé" in q.error for q in requests(app))
    with app.state.core.session() as s:
        s.scalars(select(SyncFolder)).one().dirname = "test-operator - Scans"
        s.scalars(select(User).where(User.username == "test-operator")).one().profile = UserProfile.READER
    sync.run_once(full=True)
    assert not [f for f in st.folders if f.startswith("galadriel.")]


def test_syncthing_down_leaves_requests_pending_and_drift_is_repaired(world):
    app, st, sync, owner, operator, _ = world
    sync.check()
    owner.put("/api/sync", json={"enabled": True})
    operator.post("/api/sync/devices", json={"device_id": PHONE, "name": "Pixel"})
    operator.post(f"/api/sync/devices/{PHONE}/folders", json={"label": "Scans"})
    st.down = True
    with pytest.raises(Unavailable):
        sync.run_once()
    assert all(q.status is SyncRequestStatus.PENDING for q in requests(app))
    st.down = False
    sync.run_once()
    (fid,) = [f for f in st.folders if f.startswith("galadriel.")]
    st.folders[fid]["type"] = "sendreceive"  # modifié à la main dans l'interface de Syncthing
    st.folders["perso"] = {"id": "perso", "path": "/ailleurs", "type": "sendreceive", "devices": []}
    sync.run_once(full=True)
    assert st.folders[fid]["type"] == "receiveonly" and "perso" in st.folders  # le reste n'est pas touché


def test_a_missing_mount_is_reported(world):
    app, st, sync, *_ = world
    st.mounted = False
    with pytest.raises(Exception, match="volume de la boîte d'arrivée"):
        sync.check()


def test_a_deleted_account_takes_its_phone_away(world):
    app, st, sync, owner, operator, _ = world
    sync.check()
    owner.put("/api/sync", json={"enabled": True})
    operator.post("/api/sync/devices", json={"device_id": PHONE, "name": "Pixel"})
    operator.post(f"/api/sync/devices/{PHONE}/folders", json={"label": "Scans"})
    sync.run_once()
    with app.state.core.session() as s:
        uid = s.scalars(select(User.id).where(User.username == "test-operator")).one()
    assert owner.delete(f"/api/users/{uid}").status_code == 200
    assert sync.run_once() == 1
    assert not [f for f in st.folders if f.startswith("galadriel.")] and PHONE not in st.devices


def test_console_screen_shows_numbers_only(world, settings):
    from app.console.app import create_app as console_app  # noqa: PLC0415

    app, st, sync, owner, operator, _ = world
    console = console_app(settings, syncthing=SyncthingSettings("http://syncthing:8384", "clé"), syncthing_client=st)
    row, _ = console.state.auth.create("mathieu", "Mathieu")
    with console.state.core.session() as s:
        s.get(Manager, row.id).must_change_password = False
    client = TestClient(console)
    client.cookies.set(MANAGER_COOKIE, console.state.auth.open_session(row, "testclient", "pytest"))
    r = client.post("/api/syncthing/test")
    assert r.status_code == 200 and r.json()["server_device_id"] == SERVER
    body = client.get("/api/syncthing").json()
    assert body["settings"] == {"url": "http://syncthing:8384", "inbox": "/var/syncthing/inbox", "api_key": True}
    assert "clé" not in str(body)
