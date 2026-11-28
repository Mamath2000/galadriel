"""Écriture des métadonnées (EXIF/XMP) via exiftool."""

from __future__ import annotations

import re
import shutil
import subprocess
from pathlib import Path

from pydantic import BaseModel, Field, field_validator

_DATE_RE = re.compile(r"^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$")


class Metadata(BaseModel):
    date_taken: str | None = Field(None, description="AAAA, AAAA-MM, AAAA-MM-JJ ou AAAA-MM-JJ HH:MM[:SS]")
    description: str | None = None
    keywords: list[str] = []
    latitude: float | None = Field(None, ge=-90, le=90)
    longitude: float | None = Field(None, ge=-180, le=180)

    @field_validator("date_taken")
    @classmethod
    def _check_date(cls, v: str | None) -> str | None:
        if v is not None and not _DATE_RE.match(v.strip()):
            raise ValueError("date invalide")
        return v.strip() if v else v


def exif_datetime(value: str) -> str:
    """Convertit une date partielle en `AAAA:MM:JJ HH:MM:SS` (mois/jour = 01, heure = midi si inconnus)."""
    m = _DATE_RE.match(value.strip())
    if not m:
        raise ValueError("date invalide")
    y, mo, d, hh, mm, ss = m.groups()
    return f"{y}:{mo or '01'}:{d or '01'} {hh or '12'}:{mm or '00'}:{ss or '00'}"


def xmp_date(value: str) -> str:
    """Date XMP à la précision saisie (`1985`, `1985:07`, `1985:07:14`, `1985:07:14 08:30:00`).

    L'EXIF n'accepte qu'une date complète : c'est le XMP qui garde la précision, relue par le scanner.
    """
    m = _DATE_RE.match(value.strip())
    if not m:
        raise ValueError("date invalide")
    y, mo, d, hh, mm, ss = m.groups()
    out = ":".join(p for p in (y, mo, d) if p)
    if hh:
        out += f" {hh}:{mm}:{ss or '00'}"
    return out


def exiftool_available() -> bool:
    return shutil.which("exiftool") is not None


def build_args(meta: Metadata) -> list[str]:
    args: list[str] = []
    if meta.date_taken:
        dt = exif_datetime(meta.date_taken)
        args += [f"-DateTimeOriginal={dt}", f"-CreateDate={dt}", f"-ModifyDate={dt}"]
        args += [f"-XMP-photoshop:DateCreated={xmp_date(meta.date_taken)}"]
    if meta.description:
        args += [f"-ImageDescription={meta.description}", f"-XMP-dc:Description={meta.description}"]
    for kw in meta.keywords:
        args += [f"-XMP-dc:Subject+={kw}", f"-IPTC:Keywords+={kw}"]
    if meta.latitude is not None and meta.longitude is not None:
        args += [
            f"-GPSLatitude={abs(meta.latitude)}",
            f"-GPSLatitudeRef={'N' if meta.latitude >= 0 else 'S'}",
            f"-GPSLongitude={abs(meta.longitude)}",
            f"-GPSLongitudeRef={'E' if meta.longitude >= 0 else 'W'}",
        ]
    return args


def write_metadata(path: Path, meta: Metadata) -> None:
    """Efface toute métadonnée existante puis écrit celles demandées."""
    cmd = ["exiftool", "-overwrite_original", "-all=", *build_args(meta), str(path)]
    result = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if result.returncode != 0:
        raise RuntimeError(f"exiftool a échoué : {result.stderr.strip()}")
