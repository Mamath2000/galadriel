"""Fichiers de l'atelier : JSON de chaque photo et `plan.json`.

- JSON absent : photo à vérifier, réglages par défaut ;
- JSON illisible (syntaxe, champ inconnu, version non prise en charge) : signalé (`PhotoEntry.error`, `InvalidFile`),
  **jamais écrasé** ;
- écriture atomique : fichier temporaire caché dans le même dossier, `fsync`, puis renommage.

Une photo = un nom de base dans un lot : `20261128_140512.jpg` et `20261128_140512.dng` sont la même photo, son JSON
est `20261128_140512.json`. Une seule instance d'`Atelier` par processus (verrou du plan).
"""

from __future__ import annotations

import enum
import hashlib
import json
import os
import tempfile
import threading
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

from ..images import DETECT_MODES, RAW_EV_MAX, RAW_EXTS, RAW_WB, is_supported
from .groups import Geo, Group, PartialDate, PhotoTag, Plan, check_photo_key

PHOTO_VERSION = 1
PLAN_FILE = "plan.json"
CropRatio = Literal["orig", "1:1", "4:3", "3:2", "16:9"]  # `orig` : proportion du fichier (homelab#478)


def photo_id(key: str) -> str:
    """Identifiant d'une photo exposé par l'API : empreinte de sa clé `<lot>/<nom de base>`, jamais la clé elle-même."""
    return hashlib.sha1(f"photo:{key}".encode()).hexdigest()[:16]


class InvalidFile(Exception):
    """Fichier de l'atelier illisible : à corriger à la main, jamais écrasé."""

    def __init__(self, path: Path, reason: str):
        super().__init__(f"{path} : {reason}")
        self.path = path
        self.reason = reason


class PhotoState(enum.StrEnum):
    TODO = "todo"  # à vérifier
    CHECKED = "checked"  # vérifiée
    DISCARDED = "discarded"  # écartée


class Source(enum.StrEnum):
    JPEG = "jpeg"
    RAW = "raw"


def normalize_raw(v: dict) -> dict:
    """Réglages du développement RAW : `wb` et `exposure` seulement ; les valeurs par défaut ne sont pas gardées."""
    unknown = set(v) - {"wb", "exposure"}
    if unknown:
        raise ValueError(f"réglage RAW inconnu : {', '.join(sorted(unknown))}")
    out: dict = {}
    if "wb" in v:
        if v["wb"] not in RAW_WB:
            raise ValueError(f"balance des blancs : {', '.join(RAW_WB)}")
        if v["wb"] != "camera":
            out["wb"] = v["wb"]
    if "exposure" in v:
        ev = v["exposure"]
        if isinstance(ev, bool) or not isinstance(ev, (int, float)) or abs(ev) > RAW_EV_MAX:
            raise ValueError(f"exposition : un nombre de -{RAW_EV_MAX:g} à +{RAW_EV_MAX:g} EV")
        if round(float(ev), 2):
            out["exposure"] = round(float(ev), 2)
    return out


class PhotoFile(BaseModel):
    """JSON d'une photo. Date et lieu ne sont renseignés que s'ils diffèrent de ceux du groupe."""

    model_config = ConfigDict(extra="forbid")

    version: int = PHOTO_VERSION
    state: PhotoState = PhotoState.TODO
    # Coins normalisés (0..1) dans le repère de l'original, HG HD BD BG ; None = image entière.
    corners: list[tuple[float, float]] | None = None
    crop_ratio: CropRatio | None = None
    rotate: int = 0  # appliquée après le recadrage
    flip: bool = False  # miroir horizontal, appliqué après la rotation (miroir vertical = miroir + 180°)
    detect_mode: str = "auto"
    bw: bool = False
    source: Source | None = None  # None = automatique : JPEG s'il y en a un, sinon RAW
    raw: dict[str, float | int | bool | str] = {}  # réglages du développement RAW (#384, #388)
    tags: list[PhotoTag] = []
    description: str | None = None
    date: PartialDate | None = None
    place: str | None = Field(None, max_length=200)
    geo: Geo | None = None  # coordonnées du lieu propre à la photo ; jamais sans lieu

    @field_validator("version")
    @classmethod
    def _check_version(cls, v: int) -> int:
        if v != PHOTO_VERSION:
            raise ValueError(f"version non prise en charge : {v}")
        return v

    @field_validator("corners")
    @classmethod
    def _check_corners(cls, v: list[tuple[float, float]] | None) -> list[tuple[float, float]] | None:
        if v is None:
            return v
        if len(v) != 4 or any(not (0 <= c <= 1) for pt in v for c in pt):
            raise ValueError("4 coins normalisés (0..1) attendus")
        return v

    @field_validator("rotate")
    @classmethod
    def _check_rotate(cls, v: int) -> int:
        if v not in (0, 90, 180, 270):
            raise ValueError("rotation : 0, 90, 180 ou 270")
        return v

    @field_validator("detect_mode")
    @classmethod
    def _check_mode(cls, v: str) -> str:
        if v not in DETECT_MODES:
            raise ValueError(f"mode de détection inconnu : {v}")
        return v

    @field_validator("raw")
    @classmethod
    def _check_raw(cls, v: dict) -> dict:
        return normalize_raw(v)

    @field_validator("tags")
    @classmethod
    def _dedupe_tags(cls, v: list[PhotoTag]) -> list[PhotoTag]:
        return list(dict.fromkeys(v))

    @field_validator("description", "place")
    @classmethod
    def _blank_is_none(cls, v: str | None) -> str | None:
        return v.strip() or None if v else None

    @model_validator(mode="after")
    def _check_geo(self) -> PhotoFile:
        if self.geo and not self.place:
            raise ValueError("coordonnées sans lieu")
        return self

    def effective(self, group: Group | None) -> tuple[PartialDate | None, str | None]:
        """Date et lieu de la photo : les siens s'ils sont renseignés, sinon ceux du groupe."""
        return (self.date or (group.date if group else None), self.place or (group.place if group else None))

    def effective_geo(self, group: Group | None) -> Geo | None:
        """Coordonnées du lieu retenu : celles du lieu propre à la photo, sinon celles du lieu du groupe."""
        if self.place:
            return self.geo
        return group.geo if group else None

    def without_group_values(self, group: Group | None) -> PhotoFile:
        """Copie sans la date ni le lieu qui reprennent ceux du groupe (à appliquer avant écriture)."""
        if group is None:
            return self
        return self.model_copy(
            update={
                "date": None if self.date == group.date else self.date,
                "place": None if self.place == group.place and self.geo == group.geo else self.place,
                "geo": None if self.place == group.place and self.geo == group.geo else self.geo,
            }
        )


@dataclass
class PhotoEntry:
    """Une photo d'un lot : ses images (JPEG, RAW) et son JSON."""

    lot: str
    stem: str
    images: list[Path]
    json_path: Path
    data: PhotoFile = field(default_factory=PhotoFile)  # réglages par défaut si JSON absent ou illisible
    error: str | None = None  # JSON illisible

    @property
    def key(self) -> str:
        return f"{self.lot}/{self.stem}"

    @property
    def id(self) -> str:
        return photo_id(self.key)

    @property
    def jpeg(self) -> Path | None:
        return next((p for p in self.images if p.suffix.lower() not in RAW_EXTS), None)

    @property
    def raw_file(self) -> Path | None:
        return next((p for p in self.images if p.suffix.lower() in RAW_EXTS), None)

    @property
    def source_file(self) -> Path:
        """Image à développer, selon `source` (automatique : JPEG s'il y en a un)."""
        if self.data.source == Source.RAW and self.raw_file:
            return self.raw_file
        if self.data.source == Source.JPEG and self.jpeg:
            return self.jpeg
        return self.jpeg or self.raw_file or self.images[0]


def write_json_atomic(path: Path, obj: object) -> None:
    """Écrit `obj` en JSON : fichier temporaire caché dans le même dossier, `fsync`, puis renommage."""
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(obj, ensure_ascii=False, indent=2) + "\n"
    mode = path.stat().st_mode & 0o777 if path.exists() else 0o644
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        os.chmod(tmp, mode)
        os.replace(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


def _load(path: Path, model: type[BaseModel]) -> BaseModel | None:
    """Modèle lu depuis `path` ; None si absent ; `InvalidFile` s'il est illisible."""
    try:
        raw = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        return None
    except (OSError, UnicodeDecodeError) as e:
        raise InvalidFile(path, str(e)) from e
    try:
        return model.model_validate_json(raw)
    except ValidationError as e:
        first = e.errors()[0]
        where = ".".join(str(p) for p in first["loc"]) or "fichier"
        raise InvalidFile(path, f"{where} : {first['msg']}") from e


class Atelier:
    def __init__(self, root: Path):
        self.root = root
        self.plan_file = root / PLAN_FILE
        self._lock = threading.Lock()

    # --- lots et photos ---
    def lots(self) -> list[str]:
        """Lots présents (sous-dossiers non cachés), dans l'ordre des noms."""
        if not self.root.is_dir():
            return []
        return sorted(p.name for p in self.root.iterdir() if p.is_dir() and not p.name.startswith("."))

    def _lot_dir(self, lot: str) -> Path:
        check_photo_key(f"{lot}/x")
        d = self.root / lot
        if not d.is_dir():
            raise FileNotFoundError(lot)
        return d

    def photos(self, lot: str) -> list[PhotoEntry]:
        """Photos d'un lot (images regroupées par nom de base), avec leur JSON."""
        d = self._lot_dir(lot)
        by_stem: dict[str, list[Path]] = {}
        for p in sorted(d.iterdir()):
            if p.is_file() and not p.name.startswith(".") and is_supported(p):
                by_stem.setdefault(p.stem, []).append(p)
        return [self._entry(lot, stem, images) for stem, images in by_stem.items()]

    def photo(self, key: str) -> PhotoEntry:
        """Une photo par sa clé `<lot>/<nom de base>` ; `FileNotFoundError` si aucune image ne lui correspond."""
        lot, stem = check_photo_key(key).split("/")
        d = self._lot_dir(lot)
        images = sorted(p for p in d.glob(f"{_glob_escape(stem)}.*") if p.stem == stem and is_supported(p))
        if not images:
            raise FileNotFoundError(key)
        return self._entry(lot, stem, images)

    def find(self, uid: str) -> PhotoEntry:
        """Une photo par son identifiant (`photo_id`) ; `FileNotFoundError` si aucune ne correspond."""
        for lot in self.lots():
            try:
                d = self._lot_dir(lot)
            except (ValueError, FileNotFoundError):
                continue
            for p in d.iterdir():
                if (
                    p.is_file()
                    and not p.name.startswith(".")
                    and is_supported(p)
                    and photo_id(f"{lot}/{p.stem}") == uid
                ):
                    return self.photo(f"{lot}/{p.stem}")
        raise FileNotFoundError(uid)

    def _entry(self, lot: str, stem: str, images: list[Path]) -> PhotoEntry:
        entry = PhotoEntry(lot, stem, images, self.root / lot / f"{stem}.json")
        try:
            data = _load(entry.json_path, PhotoFile)
        except InvalidFile as e:
            entry.error = e.reason
        else:
            if data is not None:
                entry.data = data
        return entry

    def write_photo(self, key: str, data: PhotoFile) -> PhotoEntry:
        """Écrit le JSON d'une photo ; `InvalidFile` si le JSON en place est illisible (jamais écrasé)."""
        entry = self.photo(key)
        if entry.error:
            raise InvalidFile(entry.json_path, entry.error)
        data = PhotoFile.model_validate(data.model_dump())  # revalide une instance modifiée
        write_json_atomic(entry.json_path, data.model_dump(mode="json"))
        entry.data = data
        return entry

    # --- plan ---
    def read_plan(self) -> Plan:
        """Plan des groupes ; vide s'il n'existe pas encore ; `InvalidFile` s'il est illisible."""
        return _load(self.plan_file, Plan) or Plan()

    def write_plan(self, plan: Plan) -> Plan:
        with self._lock:
            return self._write_plan(plan)

    def update_plan(self, change: Callable[[Plan], Plan | None]) -> Plan:
        """Lit, modifie (`change` modifie le plan sur place ou en rend un nouveau), revalide et écrit, sous verrou."""
        with self._lock:
            plan = self.read_plan()
            return self._write_plan(change(plan) or plan)

    def _write_plan(self, plan: Plan) -> Plan:
        plan = Plan.model_validate(plan.model_dump())  # revalide après modification sur place
        write_json_atomic(self.plan_file, plan.model_dump(mode="json"))
        return plan


def _glob_escape(s: str) -> str:
    return "".join(f"[{c}]" if c in "*?[" else c for c in s)
