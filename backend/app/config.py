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

    @classmethod
    def from_env(cls) -> "Settings":
        return cls(
            inbox=Path(os.environ.get("GALADRIEL_INBOX", "./data/inbox")).resolve(),
            export=Path(os.environ.get("GALADRIEL_EXPORT", "./data/export")).resolve(),
            data=Path(os.environ.get("GALADRIEL_DATA", "./data/state")).resolve(),
        )
