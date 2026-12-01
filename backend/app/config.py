"""Configuration lue depuis les variables d'environnement."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path


def _tri(value: str | None) -> bool | None:
    """`true` / `false` forcent, vide ou absent = laisser décider."""
    if value is None or value.strip() == "":
        return None
    return value.strip().lower() == "true"


@dataclass(frozen=True)
class Settings:
    inbox: Path
    data: Path
    # Bibliothèque : arborescence de référence, indexée par la base (jamais modifiée par l'index).
    library: Path = Path("./data/library")
    # Atelier d'import : lots en cours de traitement, JSON à côté de chaque photo, plan des groupes.
    atelier: Path = Path("./data/atelier")
    # Archive : originaux, RAW et JSON des photos exportées ou écartées (jamais modifiés).
    archive: Path = Path("./data/archive")
    # URL SQLAlchemy ; vide = SQLite dans `data/galadriel.db`. Ex. : postgresql+psycopg://user@host/galadriel
    db_url: str = ""
    # Sessions : fin après ce délai sans utilisation, et dans tous les cas ce nombre de jours après la connexion.
    session_idle_hours: float = 12
    session_max_days: float = 7
    # Attribut Secure du cookie : True / False forcent ; None = selon la requête (https, ou proxy de confiance).
    cookie_secure: bool | None = None
    # Adresse EXACTE du proxy inverse devant l'API : seul lui peut dicter l'adresse (X-Forwarded-For) et le schéma.
    trust_proxy: str = ""
    # Corbeille de la bibliothèque : une suppression reste restaurable ce nombre de jours (homelab#423).
    trash_days: float = 30
    # Émet un nouveau mot de passe superadmin au démarrage (récupération), valable 15 min.
    reset_superadmin: bool = False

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
            data=Path(os.environ.get("GALADRIEL_DATA", "./data/state")).resolve(),
            library=Path(os.environ.get("GALADRIEL_LIBRARY", "./data/library")).resolve(),
            atelier=Path(os.environ.get("GALADRIEL_ATELIER", "./data/atelier")).resolve(),
            archive=Path(os.environ.get("GALADRIEL_ARCHIVE", "./data/archive")).resolve(),
            db_url=os.environ.get("GALADRIEL_DB_URL", ""),
            session_idle_hours=float(os.environ.get("GALADRIEL_SESSION_IDLE_HOURS", "12")),
            session_max_days=float(os.environ.get("GALADRIEL_SESSION_DAYS", "7")),
            cookie_secure=_tri(os.environ.get("GALADRIEL_COOKIE_SECURE")),
            trust_proxy=os.environ.get("GALADRIEL_TRUST_PROXY", "").strip(),
            reset_superadmin=os.environ.get("GALADRIEL_RESET_SUPERADMIN", "").lower() == "true",
            trash_days=float(os.environ.get("GALADRIEL_TRASH_DAYS", "30")),
        )
