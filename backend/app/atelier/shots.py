"""Prise de vue d'une photo de l'atelier, lue dans son EXIF : date, coordonnées GPS, orientation.

Sert aux photos du téléphone (homelab#415) : ordre du lot par date de prise de vue, date du groupe proposée, GPS de la
photo qui prime sur le lieu du groupe, rotation par l'orientation seule. Lecture par lots avec un seul exiftool, gardée
en mémoire tant que le fichier ne change pas.
"""

from __future__ import annotations

import threading
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

from ..db.models import DatePrecision
from ..library import dates
from ..library.exiftool import ExifTool
from .files import PhotoEntry


@dataclass(frozen=True)
class Shot:
    taken: datetime | None = None  # date et heure de prise de vue (EXIF), heure locale
    precise: bool = False  # vraie date et heure (sinon : EXIF d'une date partielle, année ou mois)
    lat: float | None = None
    lon: float | None = None
    orientation: int = 1  # EXIF, 1 à 8

    @property
    def has_gps(self) -> bool:
        return self.lat is not None and self.lon is not None


def parse(meta: dict) -> Shot:
    taken, precise = None, False
    for tag in ("EXIF:DateTimeOriginal", "EXIF:CreateDate"):
        got = dates.parse_exif(meta.get(tag))
        if got:
            taken, precise = got[0], got[1] is DatePrecision.TIME
            break
    try:
        lat, lon = float(meta["Composite:GPSLatitude"]), float(meta["Composite:GPSLongitude"])
    except (KeyError, TypeError, ValueError):
        lat = lon = None
    try:
        orientation = int(meta.get("EXIF:Orientation") or 1)
    except (TypeError, ValueError):
        orientation = 1
    return Shot(taken, precise, lat, lon, orientation if 1 <= orientation <= 8 else 1)


def source_of(entry: PhotoEntry) -> Path:
    """Fichier dont on lit l'EXIF : le JPEG s'il y en a un, sinon le RAW."""
    return entry.jpeg or entry.raw_file or entry.images[0]


class Shots:
    def __init__(self, exiftool: str = "exiftool"):
        self.exiftool = exiftool
        self._cache: dict[tuple[str, int, int], Shot] = {}
        self._lock = threading.Lock()

    def get(self, entries: list[PhotoEntry]) -> dict[str, Shot]:
        """Prise de vue de chaque photo, par identifiant ; `Shot()` vide si l'EXIF est illisible ou exiftool absent."""
        keys: dict[str, tuple[str, int, int]] = {}
        missing: list[tuple[str, Path]] = []
        with self._lock:
            for e in entries:
                path = source_of(e)
                try:
                    st = path.stat()
                except OSError:
                    continue
                key = (str(path), st.st_size, st.st_mtime_ns)
                keys[e.id] = key
                if key not in self._cache:
                    missing.append((e.id, path))
        if missing:
            try:
                with ExifTool(self.exiftool) as et:
                    rows = et.read([p for _, p in missing])
            except (OSError, RuntimeError):
                rows = [{} for _ in missing]
            with self._lock:
                for (uid, _), row in zip(missing, rows, strict=True):
                    self._cache[keys[uid]] = parse(row)
        with self._lock:
            return {uid: self._cache.get(k, Shot()) for uid, k in keys.items()}
