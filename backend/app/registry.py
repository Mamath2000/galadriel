"""Registre des instances, dans la base commune (homelab#457).

Seule la console crée une instance (`python -m app.console create-instance`, puis son interface) : il n'y a pas
d'instance par défaut. Galadriel lit le registre pour savoir quelle instance il sert.
"""

from __future__ import annotations

import fcntl
from pathlib import Path

from sqlalchemy import select

from .config import Settings
from .db import Database
from .db.core import INSTANCE_ID, InstanceRecord
from .instance import Instance, InstancePaths


class RegistryError(Exception):
    """Refus lisible (identifiant invalide, déjà pris, instance inconnue) ; `status` est le code HTTP de la console."""

    def __init__(self, message: str, status: int = 409):
        super().__init__(message)
        self.status = status


class Registry:
    def __init__(self, core: Database, instances: Path):
        self.core = core
        self.instances = instances  # GALADRIEL_DATA/instances

    def list(self) -> list[InstanceRecord]:
        with self.core.session() as s:
            return list(s.scalars(select(InstanceRecord).order_by(InstanceRecord.id)))

    def get(self, instance_id: str) -> InstanceRecord | None:
        with self.core.session() as s:
            return s.get(InstanceRecord, instance_id)

    def require(self, instance_id: str) -> InstanceRecord:
        """L'instance à servir ; sinon une erreur qui dit quoi faire."""
        known = ", ".join(i.id for i in self.list()) or "aucune"
        if not instance_id:
            raise RegistryError(
                f"GALADRIEL_INSTANCE n'est pas renseignée (instances du registre : {known}). "
                "Créer une instance : python -m app.console create-instance <id> --owner <compte>"
            )
        found = self.get(instance_id)
        if found is None:
            raise RegistryError(f"instance inconnue : {instance_id!r} (instances du registre : {known})")
        return found

    def paths(self, instance_id: str) -> InstancePaths:
        return InstancePaths.under(self.instances, instance_id)

    def create(self, instance_id: str, name: str | None = None) -> InstanceRecord:
        """Inscrit une instance et crée son arborescence et sa base. L'identifiant est figé : c'est le nom de son
        dossier. Un dossier déjà présent sous ce nom est refusé, pour ne jamais adopter des fichiers inconnus."""
        if not INSTANCE_ID.match(instance_id or ""):
            raise RegistryError("identifiant invalide : 2 à 32 caractères, minuscules, chiffres et tirets", 422)
        if self.get(instance_id) is not None:
            raise RegistryError(f"l'instance {instance_id!r} existe déjà")
        base = self.instances / instance_id
        if base.exists() and any(base.iterdir()):
            raise RegistryError(f"le dossier {base} existe déjà et n'est pas vide")
        record = InstanceRecord(id=instance_id, name=(name or "").strip() or instance_id)
        with self.core.session() as s:
            s.add(record)
        inst = Instance.open(self.instances, instance_id)
        inst.db.dispose()
        return record

    def rename(self, instance_id: str, name: str) -> InstanceRecord:
        """Change le nom affiché ; l'identifiant, lui, est figé."""
        if not name.strip():
            raise RegistryError("le nom de l'instance ne peut pas être vide", 422)
        with self.core.session() as s:
            record = s.get(InstanceRecord, instance_id)
            if record is None:
                raise RegistryError(f"instance inconnue : {instance_id!r}", 404)
            record.name = name.strip()
            return record


def open_core(settings: Settings) -> Database:
    """La base commune, migrée au passage. La console et Galadriel l'ouvrent tous les deux et peuvent démarrer en même
    temps : un verrou de fichier empêche de jouer deux fois la même migration."""
    core = Database(settings.core_url, "core")
    with (settings.core_db.parent / "core.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        core.upgrade()
    return core


def served_instance(settings: Settings, core: Database | None = None) -> Instance:
    """L'instance de `GALADRIEL_INSTANCE`, qui doit être inscrite au registre ; sinon `RegistryError`."""
    own = core is None
    core = core or open_core(settings)
    try:
        Registry(core, settings.instances).require(settings.instance)
    finally:
        if own:
            core.dispose()
    return Instance.open(settings.instances, settings.instance, trash_days=settings.trash_days)
