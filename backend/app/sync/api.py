"""Routes de l'instance pour la synchro du téléphone (homelab#471) : `/api/sync*`, classées dans `auth/policy.py`.

L'instance vient de l'application (une par instance), jamais du corps d'une requête.
"""

from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel, Field

from ..audit import record
from ..auth.api import CurrentUser, http_error
from ..auth.sessions import AuthError
from ..db import Database
from .requests import SyncSettings


class Enabled(BaseModel):
    enabled: bool


class NewDevice(BaseModel):
    device_id: str = Field(max_length=80)
    name: str = Field(default="", max_length=60)


class NewFolder(BaseModel):
    label: str = Field(max_length=40)


def create_router(sync: SyncSettings, db: Database) -> APIRouter:
    router = APIRouter()

    def run(fn, user, summary: str | None = None):
        try:
            out = fn()
        except AuthError as e:
            raise http_error(e) from None
        if summary:
            record(db, user.username, "sync", summary)
        return out

    @router.get("/api/sync")
    def view(user: CurrentUser):
        return sync.view(user)

    @router.put("/api/sync")
    def set_enabled(body: Enabled, user: CurrentUser):
        what = "synchro du téléphone activée" if body.enabled else "synchro du téléphone coupée"
        run(lambda: sync.set_enabled(user, body.enabled), user, what)
        return sync.view(user)

    @router.post("/api/sync/devices", status_code=201)
    def add_device(body: NewDevice, user: CurrentUser):
        device = run(lambda: sync.add_device(user, body.device_id, body.name), user)
        record(db, user.username, "sync", f"téléphone « {body.name or 'Téléphone'} » déclaré ({device[:7]})")
        return sync.view(user)

    @router.delete("/api/sync/devices/{device_id}")
    def remove_device(device_id: str, user: CurrentUser):
        run(lambda: sync.remove_device(user, device_id), user, f"téléphone retiré ({device_id[:7]})")
        return sync.view(user)

    @router.post("/api/sync/devices/{device_id}/folders", status_code=201)
    def add_folder(device_id: str, body: NewFolder, user: CurrentUser):
        run(lambda: sync.add_folder(user, device_id, body.label), user, f"dossier « {body.label} » ajouté")
        return sync.view(user)

    @router.delete("/api/sync/folders/{sync_folder}")
    def remove_folder(sync_folder: int, user: CurrentUser):
        run(lambda: sync.remove_folder(user, sync_folder), user, f"dossier n° {sync_folder} retiré")
        return sync.view(user)

    return router
