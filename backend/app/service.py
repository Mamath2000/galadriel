"""Identifiant d'une photo de la bibliothèque et validation d'un chemin de groupe."""

from __future__ import annotations

import hashlib
import re
from pathlib import Path

_BAD_PART = re.compile(r'[\\:*?"<>|\x00-\x1f]')


def photo_id(rel: Path) -> str:
    return hashlib.sha1(rel.as_posix().encode()).hexdigest()[:16]


def safe_group(group: str) -> Path:
    """Valide un chemin de groupe relatif (`1985/Vacances`) : pas de `..`, pas de chemin absolu."""
    parts = [p.strip() for p in group.replace("\\", "/").split("/") if p.strip()]
    for p in parts:
        if p in {".", ".."} or _BAD_PART.search(p) or len(p) > 100:
            raise ValueError(f"nom de groupe invalide : {p!r}")
    if not parts:
        raise ValueError("groupe vide")
    return Path(*parts)
