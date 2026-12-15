"""Une instance : la photothèque d'une personne ou d'une famille (homelab#416, #456).

Ce que l'application construisait une seule fois pour LA bibliothèque est regroupé ici : chemins, base, verrou
d'écriture, scan, opérations sur les fichiers, atelier, boîte d'arrivée. Deux instances ne partagent rien de tout cela.
Chaque instance vit dans `GALADRIEL_DATA/instances/<id>/` avec sa base ; toutes sont créées par la console (pas
d'instance par défaut, `registry.py`). Un processus les sert toutes, chacune avec sa propre application (`hub.py`,
homelab#459).

Règle : un chemin de fichier d'une instance se lit dans `InstancePaths`, jamais dans `Settings` directement.
"""

from __future__ import annotations

import threading
from dataclasses import dataclass
from pathlib import Path

from .atelier import Atelier
from .atelier.execute import PlanRun
from .atelier.inbox import Inbox
from .atelier.previews import Previews
from .db import Database, sqlite_url
from .geo.recent import RecentPlaces
from .library import Scanner
from .library.job import ScanJob, ScanSlots
from .library.ops import LibraryOps
from .library.scope import Scopes
from .library.writer import write_lock


@dataclass(frozen=True)
class InstancePaths:
    """Arborescence d'une instance. Tous ses chemins de fichiers en dérivent."""

    library: Path  # bibliothèque : arborescence de référence, indexée par la base
    inbox: Path  # boîte d'arrivée : scans et photos du téléphone reçus
    atelier: Path  # atelier d'import : lots ouverts, JSON par photo, plan des groupes
    archive: Path  # originaux, RAW et JSON après export
    state: Path  # miniatures, aperçus, lieux récents, sauvegardes JSON

    @property
    def thumbs(self) -> Path:
        return self.state / "thumbs"

    @property
    def library_previews(self) -> Path:
        return self.state / "library-previews"

    @property
    def atelier_previews(self) -> Path:
        return self.state / "atelier-previews"

    @property
    def recent_places(self) -> Path:
        return self.state / "places.json"

    @property
    def backups(self) -> Path:
        return self.state / "backups"

    @property
    def database(self) -> Path:
        """Base de l'instance : l'index de sa bibliothèque, ses albums, favoris, partages et journal."""
        return self.state / "galadriel.db"

    @classmethod
    def under(cls, instances: Path, instance_id: str) -> InstancePaths:
        """L'arborescence `instances/<id>/{library,inbox,atelier,archive,state}`."""
        base = instances / instance_id
        return cls(
            library=base / "library",
            inbox=base / "inbox",
            atelier=base / "atelier",
            archive=base / "archive",
            state=base / "state",
        )

    def create(self) -> None:
        for d in (self.library, self.inbox, self.atelier, self.archive, self.state):
            d.mkdir(parents=True, exist_ok=True)


class Instance:
    """Une photothèque et tout ce qui travaille dessus. Les routes de l'API reçoivent ses éléments, jamais des chemins
    globaux."""

    def __init__(
        self,
        paths: InstancePaths,
        db: Database,
        *,
        id: str,
        trash_days: float = 30,
        scan_slots: ScanSlots | None = None,
    ):
        self.id = id
        self.paths = paths
        self.db = db
        # Une écriture à la fois dans CETTE bibliothèque : scan, métadonnées, opérations, exécution du plan.
        self.write_lock: threading.Lock = write_lock(paths.library)
        self.scan_job = ScanJob(self.scanner, self.write_lock, scan_slots, name=id)
        # Opérations sur les fichiers (homelab#421-423).
        self.ops = LibraryOps(
            db,
            paths.library,
            paths.thumbs,
            paths.library_previews,
            trash_days=trash_days,
            reindex=lambda rels: self.scanner().index_files(rels),
        )
        self.scopes = Scopes(db)
        self.atelier = Atelier(paths.atelier)
        self.previews = Previews(paths.atelier_previews)
        self.plan_run = PlanRun(self.atelier, db, paths.library, paths.archive, paths.thumbs, self.previews)
        self.recent_places = RecentPlaces(paths.recent_places)  # lieux choisis, proposés en premier ensuite
        self.inbox = Inbox(paths.inbox, self.atelier)

    def scanner(self, *, make_thumbs: bool = True) -> Scanner:
        return Scanner(self.db, self.paths.library, self.paths.thumbs, make_thumbs=make_thumbs)

    def recover(self) -> None:
        """Au démarrage : une opération interrompue par un arrêt est défaite, la corbeille expirée est vidée."""
        if self.paths.library.is_dir():
            self.ops.recover()
            self.ops.maybe_purge()

    @classmethod
    def open(
        cls, instances: Path, instance_id: str, *, trash_days: float = 30, scan_slots: ScanSlots | None = None
    ) -> Instance:
        """Ouvre une instance du registre : sa base est créée ou migrée au passage, sous un verrou de fichier (la
        console, Galadriel et une commande peuvent l'ouvrir en même temps)."""
        paths = InstancePaths.under(instances, instance_id)
        paths.create()
        db = Database(sqlite_url(paths.database), "instance")
        db.upgrade(lock=paths.state / "galadriel.lock")
        return cls(paths, db, id=instance_id, trash_days=trash_days, scan_slots=scan_slots)

    def forget_user(self, user_id: int) -> None:
        """Un compte de la base commune a été supprimé : ce qui le désigne ici disparaît (pas de clé étrangère entre
        les deux bases)."""
        from .db.models import ShareUser, UserScope

        with self.db.session() as s:
            s.query(UserScope).filter(UserScope.user_id == user_id).delete()
            s.query(ShareUser).filter(ShareUser.user_id == user_id).delete()
