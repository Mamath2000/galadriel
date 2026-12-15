"""Plusieurs instances étanches dans un même processus (homelab#459).

Chaque instance a **sa propre application** (`instance_app.create_instance_app`) : ses routes ne connaissent que ses
objets (base, dossiers, verrous, comptes), il n'y a donc rien à filtrer ni à oublier dans une route. `Hub` les ouvre et
les garde ; `InstanceRoute` aiguille chaque requête vers la bonne :

- `/api/shared/<partage>/*` : l'instance qui possède le partage, quel que soit le compte connecté ;
- tout autre `/api/*` : l'instance du compte de la session.

L'aiguillage ne donne aucun droit : l'application de l'instance vérifie elle-même la session et le profil
(`auth.api.guard`), avec un service de comptes qui ne connaît que les siens.
"""

from __future__ import annotations

import logging
import re
import threading
import time
from dataclasses import dataclass

from fastapi import FastAPI, HTTPException, Request
from starlette.concurrency import run_in_threadpool
from starlette.routing import BaseRoute, Match
from starlette.types import Receive, Scope, Send

from .auth.api import read_session
from .auth.service import Accounts, AuthService
from .config import Settings
from .db import Database
from .instance import Instance
from .instance_app import create_instance_app
from .library.job import ScanSlots
from .registry import Registry
from .shares import Shares

log = logging.getLogger("galadriel.hub")

RETRY_AFTER = 10.0  # secondes avant de retenter l'ouverture d'une instance en panne
_SHARED = "/api/shared/"
_SHARE_UID = re.compile(r"^[0-9a-f]{16}$")


@dataclass(frozen=True)
class Served:
    """Une instance ouverte et ce qui la sert."""

    instance: Instance
    auth: AuthService
    shares: Shares
    app: FastAPI


class Hub:
    def __init__(self, core: Database, geo: Database, settings: Settings):
        self.core, self.geo, self.settings = core, geo, settings
        self.registry = Registry(core, settings.instances)
        self.scan_slots = ScanSlots(settings.max_scans)  # plafond commun à toutes les instances
        self._served: dict[str, Served] = {}
        self._failed: dict[str, float] = {}  # instance en panne -> date du dernier essai
        self._opening = threading.Lock()
        self._share_owner: dict[str, str] = {}  # partage -> instance ; ne change jamais (identifiants aléatoires)

    def open_all(self) -> None:
        """Au démarrage : bases migrées et opérations interrompues défaites. Une instance en panne n'empêche pas les
        autres de servir."""
        for record in self.registry.list():
            self.get(record.id)

    def get(self, instance_id: str) -> Served | None:
        """L'instance, ouverte au besoin (la console peut en créer à tout moment) ; None si elle est inconnue ou en
        panne."""
        served = self._served.get(instance_id)
        if served is not None:
            return served
        with self._opening:
            served = self._served.get(instance_id)
            if served is not None:
                return served
            if time.monotonic() - self._failed.get(instance_id, float("-inf")) < RETRY_AFTER:
                return None
            if self.registry.get(instance_id) is None:
                return None
            try:
                served = self._open(instance_id)
            except Exception:  # noqa: BLE001 - base illisible, disque absent… : les autres instances continuent
                log.exception("instance %r en panne : elle ne peut pas être ouverte", instance_id)
                self._failed[instance_id] = time.monotonic()
                return None
            self._failed.pop(instance_id, None)
            self._served[instance_id] = served
            return served

    def _open(self, instance_id: str) -> Served:
        base = self.registry.paths(instance_id).state.parent
        if not base.is_dir():  # disque absent ? ne surtout pas repartir d'une instance vide
            raise FileNotFoundError(f"dossier de l'instance absent : {base}")
        instance = Instance.open(
            self.settings.instances,
            instance_id,
            trash_days=self.settings.trash_days,
            scan_slots=self.scan_slots,
        )
        try:
            instance.recover()  # une opération interrompue par un arrêt est défaite
            auth = AuthService(
                self.core,
                instance_id,
                forget=instance.forget_user,
                idle_hours=self.settings.session_idle_hours,
                max_days=self.settings.session_max_days,
            )
            shares = Shares(instance.db, auth, self.settings)
            app = create_instance_app(instance, auth, shares, self.geo, self.settings)
        except BaseException:
            instance.db.dispose()
            raise
        return Served(instance, auth, shares, app)

    def all(self) -> list[Served]:
        """Les instances du registre qui peuvent servir."""
        found = (self.get(record.id) for record in self.registry.list())
        return [served for served in found if served is not None]

    def owner_of_share(self, uid: str) -> Served | None:
        """L'instance qui possède ce partage. Cherché dans chaque base une fois, puis retenu : un partage ne change pas
        d'instance, et un partage révoqué est refusé par la sienne."""
        if not _SHARE_UID.match(uid):
            return None
        known = self._share_owner.get(uid)
        if known is not None:
            return self.get(known)
        for served in self.all():
            if served.shares.exists(uid):
                self._share_owner[uid] = served.instance.id
                return served
        return None

    def dispose(self) -> None:
        for served in self._served.values():
            served.instance.db.dispose()
        self._served.clear()


class InstanceRoute(BaseRoute):
    """Tout ce que l'application frontale ne traite pas elle-même sous `/api/` part, tel quel, à une instance."""

    def __init__(self, hub: Hub, accounts: Accounts, settings: Settings):
        self.hub, self.accounts, self.settings = hub, accounts, settings

    def matches(self, scope: Scope) -> tuple[Match, Scope]:
        if scope["type"] == "http" and scope["path"].startswith("/api/"):
            return Match.FULL, {}
        return Match.NONE, {}

    def target(self, request: Request) -> FastAPI:
        path = request.scope["path"]
        if path.startswith(_SHARED):
            served = self.hub.owner_of_share(path[len(_SHARED) :].split("/", 1)[0])
            if served is None:
                raise HTTPException(404, "partage introuvable")
            return served.app
        # lecture seule : c'est la garde de l'instance qui authentifie et compte l'utilisation de la session
        found = read_session(self.accounts, self.settings, request, touch=False)
        if found is None:
            raise HTTPException(401, "unauthorized")
        served = self.hub.get(found[0].instance_id)
        if served is None:
            raise HTTPException(503, "instance_unavailable")
        return served.app

    async def handle(self, scope: Scope, receive: Receive, send: Send) -> None:
        app = await run_in_threadpool(self.target, Request(scope))
        await app(scope, receive, send)
