"""Côté instance : l'état voulu de la synchro du téléphone et les demandes à la console (homelab#471).

Chaque changement écrit l'état voulu **et** une `SyncRequest` dans la même transaction : la console ne lit que la base
commune, comme pour les e-mails. Rien ici ne parle à Syncthing ni ne connaît un chemin du serveur.

Droits (vérifiés ici, en plus de `policy.py`) : le propriétaire active ou coupe la synchro de son instance ; le
propriétaire et les opérateurs déclarent **leur** téléphone et ses dossiers ; le propriétaire peut retirer ceux des
autres. Un lecteur n'importe pas, il n'a pas de téléphone ici.
"""

from __future__ import annotations

import re
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..auth.sessions import AuthError
from ..db import Database
from ..db.core import (
    SyncDevice,
    SyncFolder,
    SyncInstance,
    SyncRequest,
    SyncRequestStatus,
    SyncState,
    User,
    UserProfile,
)
from ..mail.templates import one_line
from .device_id import canonical

ENABLE, DISABLE, DEVICE, FOLDER, RECONCILE = "enable", "disable", "device", "folder", "reconcile"
KINDS = {ENABLE, DISABLE, DEVICE, FOLDER, RECONCILE}

MAX_DEVICES = 10  # téléphones par instance
MAX_FOLDERS = 5  # dossiers par téléphone
MAX_REQUESTS_PER_HOUR = 30  # par instance

# Libellé d'un dossier du téléphone : il entre dans le nom du lot (`<identifiant> - <libellé>`).
_LABEL = re.compile(r"^[\w][\w .'()-]{0,39}$")


def utcnow() -> datetime:
    return datetime.now(UTC).replace(tzinfo=None)


def folder_id(instance_id: str, folder: int) -> str:
    """ID du dossier Syncthing (le point n'apparaît jamais dans un identifiant d'instance)."""
    return f"galadriel.{instance_id}.{folder}"


def server_state(core: Database) -> SyncState | None:
    with core.session() as s:
        state = s.get(SyncState, 1)
        if state is not None:
            s.expunge(state)
        return state


def available(state: SyncState | None) -> bool:
    """La console a reçu l'adresse et la clé de Syncthing, et a lu l'ID du serveur."""
    return state is not None and state.configured and bool(state.server_device_id)


def _request(s: Session, instance_id: str, kind: str, summary: str, user: User | None) -> None:
    since = utcnow() - timedelta(hours=1)
    recent = s.scalar(
        select(func.count()).where(SyncRequest.instance_id == instance_id, SyncRequest.created_at > since)
    )
    if recent >= MAX_REQUESTS_PER_HOUR:
        raise AuthError("sync_too_many_requests", 429, retry_after=600)
    s.add(
        SyncRequest(
            instance_id=instance_id,
            kind=kind,
            summary=one_line(summary, 200),
            user_id=user.id if user else None,
            status=SyncRequestStatus.PENDING,
            created_at=utcnow(),
        )
    )


def request_reconcile(s: Session, instance_id: str, summary: str) -> None:
    """Réveille la console pour une instance (compte supprimé…), sans plafond : ce n'est pas un utilisateur qui la
    demande."""
    s.add(
        SyncRequest(
            instance_id=instance_id,
            kind=RECONCILE,
            summary=one_line(summary, 200),
            status=SyncRequestStatus.PENDING,
            created_at=utcnow(),
        )
    )


class SyncSettings:
    """La synchro d'UNE instance, vue de cette instance."""

    def __init__(self, core: Database, instance_id: str):
        self.core, self.instance = core, instance_id

    # --- lecture ---
    def view(self, user: User) -> dict:
        state = server_state(self.core)
        owner = user.profile is UserProfile.OWNER
        with self.core.session() as s:
            row = s.get(SyncInstance, self.instance)
            devices = list(
                s.scalars(
                    select(SyncDevice).where(SyncDevice.instance_id == self.instance).order_by(SyncDevice.added_at)
                )
            )
            folders = list(
                s.scalars(select(SyncFolder).where(SyncFolder.instance_id == self.instance).order_by(SyncFolder.id))
            )
            names = {
                u.id: u.name or u.username for u in s.scalars(select(User).where(User.instance_id == self.instance))
            }
            pending = s.scalar(
                select(func.count()).where(
                    SyncRequest.instance_id == self.instance, SyncRequest.status == SyncRequestStatus.PENDING
                )
            )
            last_failed = s.scalar(
                select(SyncRequest)
                .where(SyncRequest.instance_id == self.instance, SyncRequest.status == SyncRequestStatus.FAILED)
                .order_by(SyncRequest.id.desc())
                .limit(1)
            )
            visible = [d for d in devices if owner or d.user_id == user.id]
            return {
                "available": available(state),
                "server_device_id": state.server_device_id if available(state) else None,
                "enabled": bool(row and row.enabled),
                "applied_at": row.applied_at if row else None,
                "error": row.error if row else None,
                "pending": pending,
                "last_refused": last_failed.error if last_failed else None,
                "can_enable": owner,
                "devices": [
                    {
                        "device_id": d.device_id,
                        "name": d.name,
                        "user": names.get(d.user_id),
                        "mine": d.user_id == user.id,
                        "added_at": d.added_at,
                        "folders": [
                            {
                                "id": f.id,
                                "label": f.label,
                                "folder_id": folder_id(self.instance, f.id),
                                "lot": f.dirname,
                            }
                            for f in folders
                            if f.device_id == d.device_id
                        ],
                    }
                    for d in visible
                ],
            }

    # --- écritures ---
    def set_enabled(self, user: User, enabled: bool) -> None:
        if user.profile is not UserProfile.OWNER:
            raise AuthError("forbidden", 403)
        if enabled and not available(server_state(self.core)):
            raise AuthError("sync_unavailable", 409)
        with self.core.session() as s:
            row = s.get(SyncInstance, self.instance)
            if row is None:
                row = SyncInstance(instance_id=self.instance, enabled=False, updated_at=utcnow())
                s.add(row)
            if row.enabled == enabled:
                return
            row.enabled, row.updated_at = enabled, utcnow()
            _request(
                s,
                self.instance,
                ENABLE if enabled else DISABLE,
                "synchro activée" if enabled else "synchro coupée",
                user,
            )

    def add_device(self, user: User, device_id: str, name: str) -> str:
        self._importer(user)
        try:
            device = canonical(device_id)
        except ValueError as e:
            raise AuthError("invalid_device_id", 422) from e
        state = server_state(self.core)
        if state is not None and state.server_device_id == device:
            raise AuthError("invalid_device_id", 422)  # l'ID du serveur lui-même
        name = one_line(name, 60) or "Téléphone"
        with self.core.session() as s:
            if s.get(SyncDevice, device) is not None:
                # ici ou dans une autre instance : un téléphone ne sert qu'une instance (on ne dit pas laquelle)
                raise AuthError("device_taken", 409)
            count = s.scalar(select(func.count()).where(SyncDevice.instance_id == self.instance))
            if count >= MAX_DEVICES:
                raise AuthError("too_many_devices", 409)
            s.add(
                SyncDevice(device_id=device, instance_id=self.instance, user_id=user.id, name=name, added_at=utcnow())
            )
            try:
                s.flush()
            except IntegrityError:
                raise AuthError("device_taken", 409) from None
            _request(s, self.instance, DEVICE, f"téléphone « {name} » ajouté ({device[:7]})", user)
        return device

    def remove_device(self, user: User, device_id: str) -> None:
        with self.core.session() as s:
            device = self._device(s, user, device_id)
            s.delete(device)  # ses dossiers suivent (clé étrangère)
            _request(s, self.instance, DEVICE, f"téléphone « {device.name} » retiré ({device.device_id[:7]})", user)

    def add_folder(self, user: User, device_id: str, label: str) -> int:
        label = " ".join((label or "").split())
        if not _LABEL.match(label):
            raise AuthError("invalid_folder_label", 422)
        with self.core.session() as s:
            device = self._device(s, user, device_id, own=True)
            count = s.scalar(select(func.count()).where(SyncFolder.device_id == device.device_id))
            if count >= MAX_FOLDERS:
                raise AuthError("too_many_folders", 409)
            owner = s.get(User, device.user_id)
            dirname = f"{owner.username} - {label}"
            taken = s.scalar(
                select(SyncFolder.id).where(SyncFolder.instance_id == self.instance, SyncFolder.dirname == dirname)
            )
            if taken is not None:
                raise AuthError("folder_taken", 409)
            folder = SyncFolder(
                instance_id=self.instance,
                user_id=device.user_id,
                device_id=device.device_id,
                label=label,
                dirname=dirname,
                created_at=utcnow(),
            )
            s.add(folder)
            s.flush()
            _request(s, self.instance, FOLDER, f"dossier « {label} » du téléphone « {device.name} » ajouté", user)
            return folder.id

    def remove_folder(self, user: User, folder: int) -> None:
        with self.core.session() as s:
            row = s.get(SyncFolder, folder)
            if row is None or row.instance_id != self.instance:
                raise AuthError("folder_not_found", 404)
            if row.user_id != user.id and user.profile is not UserProfile.OWNER:
                raise AuthError("folder_not_found", 404)
            s.delete(row)
            _request(s, self.instance, FOLDER, f"dossier « {row.label} » retiré", user)

    # --- outils ---
    @staticmethod
    def _importer(user: User) -> None:
        if user.profile not in (UserProfile.OWNER, UserProfile.OPERATOR):
            raise AuthError("forbidden", 403)

    def _device(self, s: Session, user: User, device_id: str, own: bool = False) -> SyncDevice:
        """Un téléphone de CETTE instance : le sien, ou n'importe lequel pour le propriétaire (sauf `own`)."""
        self._importer(user)
        try:
            device = s.get(SyncDevice, canonical(device_id))
        except ValueError:
            device = None
        if device is None or device.instance_id != self.instance:
            raise AuthError("device_not_found", 404)
        if device.user_id != user.id and (own or user.profile is not UserProfile.OWNER):
            raise AuthError("device_not_found", 404)
        return device
