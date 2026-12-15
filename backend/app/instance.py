"""Une instance : la photothèque d'une personne ou d'une famille (homelab#416, #456).

Ce que l'application construisait une seule fois pour LA bibliothèque est regroupé ici : chemins, base, verrou
d'écriture, scan, opérations sur les fichiers, atelier, boîte d'arrivée. Deux instances ne partagent rien de tout cela.
Pour l'instant il n'y en a qu'une, construite depuis la configuration ; plusieurs instances, chacune dans son dossier
`instances/<id>/` avec sa base, toutes créées par la console (pas d'instance par défaut), viennent avec homelab#459.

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
from .config import Settings
from .db import Database
from .geo.recent import RecentPlaces
from .library import Scanner
from .library.job import ScanJob
from .library.ops import LibraryOps
from .library.scope import Scopes
from .library.writer import write_lock

DEFAULT_ID = "default"  # provisoire : l'instance unique d'avant homelab#459, qui n'aura pas d'instance par défaut


@dataclass(frozen=True)
class InstancePaths:
    """Arborescence d'une instance. Tous ses chemins de fichiers en dérivent : c'est le seul endroit à changer pour la
    ranger sous `instances/<id>/`."""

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

    @classmethod
    def from_settings(cls, settings: Settings) -> InstancePaths:
        """L'instance unique d'avant le multi-instance : les dossiers de la configuration."""
        return cls(
            library=settings.library,
            inbox=settings.inbox,
            atelier=settings.atelier,
            archive=settings.archive,
            state=settings.data,
        )


class Instance:
    """Une photothèque et tout ce qui travaille dessus. Les routes de l'API reçoivent ses éléments, jamais des chemins
    globaux."""

    def __init__(self, paths: InstancePaths, db: Database, *, trash_days: float = 30, id: str = DEFAULT_ID):
        self.id = id
        self.paths = paths
        self.db = db
        # Une écriture à la fois dans CETTE bibliothèque : scan, métadonnées, opérations, exécution du plan.
        self.write_lock: threading.Lock = write_lock(paths.library)
        self.scan_job = ScanJob(self.scanner, self.write_lock)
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
    def from_settings(cls, settings: Settings, db: Database) -> Instance:
        return cls(InstancePaths.from_settings(settings), db, trash_days=settings.trash_days)
