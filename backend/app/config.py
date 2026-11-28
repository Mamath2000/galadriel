"""Configuration lue depuis les variables d'environnement."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Settings:
    inbox: Path
    export: Path
    data: Path
    # Bibliothèque : arborescence de référence, indexée par la base (jamais modifiée par l'index).
    library: Path = Path("./data/library")
    # Atelier d'import : lots en cours de traitement, JSON à côté de chaque photo, plan des groupes.
    atelier: Path = Path("./data/atelier")
    # Archive : originaux, RAW et JSON des photos exportées ou écartées (jamais modifiés).
    archive: Path = Path("./data/archive")
    # URL SQLAlchemy ; vide = SQLite dans `data/galadriel.db`. Ex. : postgresql+psycopg://user@host/galadriel
    db_url: str = ""

    @property
    def thumbs(self) -> Path:
        return self.data / "thumbs"

    @property
    def database_url(self) -> str:
        return self.db_url or f"sqlite:///{self.data / 'galadriel.db'}"

    @classmethod
    def from_env(cls) -> Settings:
        return cls(
            inbox=Path(os.environ.get("GALADRIEL_INBOX", "./data/inbox")).resolve(),
            export=Path(os.environ.get("GALADRIEL_EXPORT", "./data/export")).resolve(),
            data=Path(os.environ.get("GALADRIEL_DATA", "./data/state")).resolve(),
            library=Path(os.environ.get("GALADRIEL_LIBRARY", "./data/library")).resolve(),
            atelier=Path(os.environ.get("GALADRIEL_ATELIER", "./data/atelier")).resolve(),
            archive=Path(os.environ.get("GALADRIEL_ARCHIVE", "./data/archive")).resolve(),
            db_url=os.environ.get("GALADRIEL_DB_URL", ""),
        )
