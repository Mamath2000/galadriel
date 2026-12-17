"""Côté console : fait converger Syncthing vers l'état voulu des instances (homelab#471).

La console ne rejoue pas les demandes une à une : pour une instance qui en a, elle relit **tout** son état voulu,
le compare à la configuration de Syncthing et corrige l'écart. Une demande rejouée, un arrêt au milieu, une
configuration de Syncthing perdue ou modifiée à la main : le passage suivant remet tout d'équerre. Un passage complet
a lieu au démarrage et toutes les heures.

**Rien de la base n'est cru sur parole** (Galadriel, exposé, peut y écrire) : l'instance doit être au registre, le
chemin est calculé ici (`<inbox>/<instance>/<dirname>`, `dirname` revalidé), l'ID d'appareil revalidé, le compte
doit être propriétaire ou opérateur de cette instance, et les plafonds sont réappliqués.

Périmètre dans Syncthing : les dossiers `galadriel.<instance>.<n>` et les appareils nommés `galadriel.<instance>: …`.
La console ne touche à rien d'autre.
"""

from __future__ import annotations

import logging
import re
import threading
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import timedelta
from pathlib import Path, PurePosixPath

from sqlalchemy import select, update

from ..db import Database
from ..db.core import (
    INSTANCE_ID,
    InstanceRecord,
    SyncDevice,
    SyncFolder,
    SyncInstance,
    SyncRequest,
    SyncRequestStatus,
    SyncState,
    User,
    UserProfile,
)
from ..mail.queue import enqueue
from ..mail.templates import SYNC_DEVICE
from .device_id import canonical
from .requests import MAX_DEVICES, MAX_FOLDERS, utcnow
from .syncthing import Client, KeyRefused, Rejected, SyncthingSettings, Unavailable

log = logging.getLogger("galadriel.sync")

POLL = 10.0  # secondes entre deux lectures des demandes
FULL = timedelta(hours=1)  # passage complet
RETRY = [timedelta(minutes=m) for m in (1, 5, 15, 30, 60)]
MOUNT_MARK = ".galadriel-mount"  # dossier témoin : Syncthing voit-il bien GALADRIEL_DATA/inbox ?
_FOLDER = re.compile(r"^galadriel\.([a-z0-9-]{2,32})\.(\d+)$")
_DIRNAME_BAD = re.compile(r"[\\/\x00-\x1f]")


def device_name(instance_id: str, name: str) -> str:
    return f"galadriel.{instance_id}: {name}"


def safe_dirname(value: str) -> bool:
    return bool(value) and value == value.strip() and not value.startswith(".") and not _DIRNAME_BAD.search(value)


@dataclass
class Wanted:
    """État voulu d'une instance, tel que la console l'accepte."""

    folders: dict[str, dict] = field(default_factory=dict)  # ID de dossier -> objet de config Syncthing
    devices: dict[str, str] = field(default_factory=dict)  # ID d'appareil -> nom
    dirs: list[str] = field(default_factory=list)  # dossiers de la boîte d'arrivée à créer
    added_by: dict[str, int] = field(default_factory=dict)  # ID d'appareil -> compte qui l'a déclaré
    refused: list[str] = field(default_factory=list)


class Reconciler:
    def __init__(
        self,
        core: Database,
        data: Path,
        settings: SyncthingSettings,
        *,
        client: Client | None = None,
        now: Callable = utcnow,
    ):
        self.core, self.data, self.settings = core, data, settings
        self.client = client or Client(settings)
        self.now = now
        self.server_id: str | None = None
        self.last_error: str | None = None
        self.paused_until = None
        self._failures = 0
        self._last_full = None
        self._lock = threading.Lock()  # un passage à la fois
        self._wake, self._stop = threading.Event(), threading.Event()
        self._thread: threading.Thread | None = None

    @property
    def inbox_host(self) -> Path:
        return self.data / "inbox"

    # --- état du serveur ----------------------------------------------------------------------------------------
    def check(self) -> dict:
        """Joint Syncthing : clé, ID du serveur, version, montage de la boîte d'arrivée ; publie le résultat dans
        `sync_state`. Lève `Unavailable` ou `KeyRefused`."""
        if not self.settings.configured:
            self._publish(configured=False, error=None)
            raise Unavailable("adresse ou clé de l'API de Syncthing absente (syncthing.env)")
        try:
            status = self.client.get("/rest/system/status")
            version = (self.client.get("/rest/system/version") or {}).get("version")
            self.server_id = canonical(status["myID"])
            self._check_mount()
            # pas d'ouverture de port par UPnP / NAT-PMP sur le routeur : la synchro passe par les relais ou le VPN
            self.client.patch("/rest/config/options", {"natEnabled": False})
        except (Unavailable, KeyRefused, Rejected) as e:
            self._publish(configured=True, error=str(e)[:300])
            raise
        except (KeyError, TypeError, ValueError) as e:
            self._publish(configured=True, error=f"réponse inattendue de Syncthing : {e}"[:300])
            raise Unavailable(str(e)) from None
        self._publish(configured=True, error=None, server=self.server_id, version=version)
        return {"server_device_id": self.server_id, "version": version}

    def _check_mount(self) -> None:
        mark = self.inbox_host / MOUNT_MARK
        mark.mkdir(parents=True, exist_ok=True)
        seen = self.client.get("/rest/system/browse", current=f"{self.settings.inbox}/{MOUNT_MARK}") or []
        if not any(str(p).rstrip("/").endswith(MOUNT_MARK) for p in seen):
            raise Rejected(
                f"Syncthing ne voit pas {self.settings.inbox}/{MOUNT_MARK} : le volume de la boîte d'arrivée "
                "manque au service syncthing (compose)"
            )

    def _publish(self, *, configured: bool, error: str | None, server: str | None = None, version=None) -> None:
        with self.core.session() as s:
            row = s.get(SyncState, 1) or SyncState(id=1)
            row.configured, row.error, row.checked_at = configured, error, self.now()
            if server:
                row.server_device_id, row.version = server, version
            s.merge(row)

    # --- état voulu ---------------------------------------------------------------------------------------------
    def wanted(self, instance_id: str) -> Wanted:
        w = Wanted()
        with self.core.session() as s:
            row = s.get(SyncInstance, instance_id)
            record = s.get(InstanceRecord, instance_id) if INSTANCE_ID.match(instance_id) else None
            known = record is not None and record.disabled_at is None
            if not (row and row.enabled and known):
                return w
            q = (
                select(SyncFolder, SyncDevice, User)
                .join(SyncDevice, SyncDevice.device_id == SyncFolder.device_id)
                .join(User, User.id == SyncFolder.user_id)
                .where(SyncFolder.instance_id == instance_id)
                .order_by(SyncFolder.id)
            )
            per_device: dict[str, int] = {}
            for folder, device, user in s.execute(q).all():
                fid = f"galadriel.{instance_id}.{folder.id}"
                if (
                    device.instance_id != instance_id
                    or user.instance_id != instance_id
                    or device.user_id != user.id
                    or user.profile not in (UserProfile.OWNER, UserProfile.OPERATOR)
                ):
                    w.refused.append(f"{fid} : compte ou téléphone d'une autre instance, ou sans droit d'import")
                    continue
                try:
                    phone = canonical(device.device_id)
                except ValueError:
                    w.refused.append(f"{fid} : ID d'appareil invalide")
                    continue
                if phone == self.server_id:
                    w.refused.append(f"{fid} : ID du serveur lui-même")
                    continue
                path = PurePosixPath(self.settings.inbox) / instance_id / folder.dirname
                if not safe_dirname(folder.dirname) or path.parent != PurePosixPath(self.settings.inbox) / instance_id:
                    w.refused.append(f"{fid} : nom de dossier refusé")
                    continue
                if phone not in w.devices and len(w.devices) >= MAX_DEVICES:
                    w.refused.append(f"{fid} : plus de {MAX_DEVICES} téléphones")
                    continue
                if per_device.get(phone, 0) >= MAX_FOLDERS:
                    w.refused.append(f"{fid} : plus de {MAX_FOLDERS} dossiers pour ce téléphone")
                    continue
                per_device[phone] = per_device.get(phone, 0) + 1
                w.devices[phone] = device_name(instance_id, device.name)
                w.added_by[phone] = user.id
                w.dirs.append(folder.dirname)
                w.folders[fid] = {
                    "id": fid,
                    "label": f"Galadriel · {instance_id} · {folder.dirname}",
                    "path": str(path),
                    "type": "receiveonly",
                    "devices": [{"deviceID": phone}],  # le serveur s'y ajoute de lui-même
                    "fsWatcherEnabled": True,
                    "rescanIntervalS": 3600,
                    "ignorePerms": True,
                    "paused": False,
                }
        return w

    # --- application --------------------------------------------------------------------------------------------
    def reconcile(self, instance_ids: list[str] | None = None) -> dict[str, list[str]]:
        """Fait converger Syncthing pour ces instances (toutes celles qu'il connaît ou que la base nomme, si None).
        Renvoie, par instance, ce qui a été refusé. Lève `Unavailable` / `KeyRefused` sans rien marquer."""
        with self._lock:
            if self.server_id is None:
                self.check()
            folders = {f["id"]: f for f in self.client.get("/rest/config/folders") or []}
            devices = {d["deviceID"]: d for d in self.client.get("/rest/config/devices") or []}
            ours = {fid: _FOLDER.match(fid).group(1) for fid in folders if _FOLDER.match(fid)}
            if instance_ids is None:
                with self.core.session() as s:
                    instance_ids = sorted(
                        set(ours.values())
                        | set(s.scalars(select(SyncInstance.instance_id)))
                        | set(s.scalars(select(SyncDevice.instance_id)))
                    )
            out = {}
            for instance_id in instance_ids:
                try:
                    out[instance_id] = self._apply(instance_id, folders, devices, ours)
                except Rejected as e:  # refus de Syncthing pour cette instance : les autres continuent
                    out[instance_id] = [f"refusé par Syncthing : {e}"]
            return out

    def _apply(self, instance_id: str, folders: dict, devices: dict, ours: dict) -> list[str]:
        w = self.wanted(instance_id)
        prefix = device_name(instance_id, "")
        new_devices, changed = [], False
        # 1. les appareils d'abord : un appareil inconnu serait retiré du dossier sans erreur (ensureExistingDevices)
        for phone, name in w.devices.items():
            current = devices.get(phone)
            if current is None or current.get("name") != name:
                body = {
                    "deviceID": phone,
                    "name": name,
                    "addresses": ["dynamic"],
                    "introducer": False,
                    "autoAcceptFolders": False,
                    "paused": False,
                }
                self.client.post("/rest/config/devices", body)
                devices[phone], changed = body, True
                if current is None:
                    new_devices.append(phone)
        # 2. dossiers voulus : dossier hôte créé ici (même utilisateur que Galadriel), puis config de Syncthing
        for dirname in w.dirs:
            (self.inbox_host / instance_id / dirname).mkdir(parents=True, exist_ok=True)
        for fid, body in w.folders.items():
            current = folders.get(fid)
            if current is None or not _same_folder(current, body):
                self.client.post("/rest/config/folders", body)
                changed = True
        # 3. ce qui n'est plus voulu
        for fid, owner in list(ours.items()):
            if owner == instance_id and fid not in w.folders:
                self.client.delete(f"/rest/config/folders/{fid}")
                folders.pop(fid, None)
                ours.pop(fid)
        if changed:  # relu tel que Syncthing l'a gardé
            folders.update({f["id"]: f for f in self.client.get("/rest/config/folders") or []})
        used = {d["deviceID"] for f in folders.values() for d in f.get("devices", [])}
        for phone, device in list(devices.items()):
            if (device.get("name") or "").startswith(prefix) and phone not in w.devices and phone not in used:
                self.client.delete(f"/rest/config/devices/{phone}")
                devices.pop(phone)
        # 4. vérification : Syncthing a-t-il gardé le téléphone dans chaque dossier ?
        problems = list(w.refused)
        for fid, body in w.folders.items():
            got = {d["deviceID"] for d in folders.get(fid, {}).get("devices", [])}
            want = {d["deviceID"] for d in body["devices"]}
            if not want <= got:
                problems.append(f"{fid} : Syncthing n'a pas gardé le téléphone dans le dossier")
        if new_devices:
            self._tell_owners(instance_id, new_devices, w)
        return problems

    def _tell_owners(self, instance_id: str, phones: list[str], w: Wanted) -> None:
        """Un téléphone ouvre l'accès à la boîte d'arrivée : tous les propriétaires en sont prévenus, même si la
        demande a été déposée par une session volée."""
        with self.core.session() as s:
            owners = list(
                s.scalars(select(User).where(User.instance_id == instance_id, User.profile == UserProfile.OWNER))
            )
            for phone in phones:
                device = s.get(SyncDevice, phone)
                by = s.get(User, w.added_by.get(phone)) if w.added_by.get(phone) else None
                params = {
                    "name": device.name if device else "",
                    "short": phone[:7],
                    "by": (by.name or by.username) if by else "",
                }
                for owner in owners:
                    enqueue(s, SYNC_DEVICE, owner, params, ref=f"sync:{phone[:7]}")

    # --- file ---------------------------------------------------------------------------------------------------
    def run_once(self, full: bool = False) -> int:
        """Traite les demandes en attente (et tout, si `full`). Renvoie le nombre de demandes traitées."""
        with self.core.session() as s:
            pending = list(
                s.execute(
                    select(SyncRequest.id, SyncRequest.instance_id).where(
                        SyncRequest.status == SyncRequestStatus.PENDING
                    )
                ).all()
            )
        if not pending and not full:
            return 0
        by_instance: dict[str, list[int]] = {}
        for rid, iid in pending:
            by_instance.setdefault(iid, []).append(rid)
        results = self.reconcile(None if full else sorted(by_instance))
        now = self.now()
        with self.core.session() as s:
            for instance_id, problems in results.items():
                error = "; ".join(problems)[:300] or None
                row = s.get(SyncInstance, instance_id)
                if row is not None:
                    row.applied_at, row.error = now, error
                ids = by_instance.get(instance_id, [])
                if ids:
                    s.execute(
                        update(SyncRequest)
                        .where(SyncRequest.id.in_(ids))
                        .values(
                            status=SyncRequestStatus.FAILED if error else SyncRequestStatus.DONE,
                            done_at=now,
                            error=error,
                        )
                    )
            # demandes d'instances qui n'ont plus rien (ni état voulu, ni dossier) : traitées par le passage
            leftover = [rid for iid, ids in by_instance.items() if iid not in results for rid in ids]
            if leftover:
                s.execute(
                    update(SyncRequest)
                    .where(SyncRequest.id.in_(leftover))
                    .values(status=SyncRequestStatus.DONE, done_at=now)
                )
        if full:
            self._last_full = now
        return len(pending)

    # --- fil ----------------------------------------------------------------------------------------------------
    def start(self) -> None:
        if not self.settings.configured or self._thread is not None:
            if not self.settings.configured:
                self._publish(configured=False, error=None)
            return
        self._thread = threading.Thread(target=self._loop, name="syncthing", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        self._wake.set()
        if self._thread is not None:
            self._thread.join(2)

    def wake(self) -> None:
        self._wake.set()

    def _loop(self) -> None:
        while not self._stop.is_set():
            if self.paused_until is None or self.now() >= self.paused_until:
                try:
                    full = self._last_full is None or self.now() - self._last_full >= FULL
                    self.run_once(full=full)
                    self._failures, self.paused_until, self.last_error = 0, None, None
                except (Unavailable, KeyRefused, Rejected) as e:
                    self._pause(str(e))
                except Exception as e:  # noqa: BLE001 - le fil continue quoi qu'il arrive
                    log.exception("synchro du téléphone : passage en erreur")
                    self._pause(f"erreur interne : {type(e).__name__}")
            self._wake.wait(POLL)
            self._wake.clear()

    def _pause(self, error: str) -> None:
        self.server_id = None  # relu au prochain essai : Syncthing a pu être réinstallé
        wait = RETRY[min(self._failures, len(RETRY) - 1)]
        self._failures += 1
        self.paused_until, self.last_error = self.now() + wait, error
        log.warning("synchro du téléphone suspendue %s : %s", wait, error)


def _same_folder(current: dict, wanted: dict) -> bool:
    if any(current.get(k) != wanted[k] for k in ("path", "type", "label", "paused")):
        return False
    have = {d.get("deviceID") for d in current.get("devices", [])}
    return {d["deviceID"] for d in wanted["devices"]} <= have and len(have) <= len(wanted["devices"]) + 1
