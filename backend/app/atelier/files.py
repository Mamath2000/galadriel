"""Fichiers de l'atelier : JSON de chaque photo et `plan.json`.

- JSON absent : photo à vérifier, réglages par défaut ;
- JSON illisible (syntaxe, champ inconnu, version non prise en charge) : signalé (`PhotoEntry.error`, `InvalidFile`),
  **jamais écrasé** ;
- écriture atomique : fichier temporaire caché dans le même dossier, `fsync`, puis renommage.

**Index en mémoire** (homelab#479) : les fichiers restent la source de vérité, mais `Atelier` garde ce qu'il a lu.
Un lot n'est relu que si la date de son dossier a changé (ajout, suppression, renommage : l'écriture atomique d'un JSON
en est un), et un JSON du lot n'est relu que si sa signature (inode, date, taille) a changé ; `plan.json` n'est relu que
s'il a changé. Les écritures faites par `Atelier` mettent l'index à jour sur place. Seul angle mort : un JSON modifié à
la main **sans renommage** (éditeur qui réécrit le fichier en place) n'est vu qu'au prochain changement du dossier, ou
après `invalidate()`. Le noyau date les fichiers avec une horloge grossière (quelques ms) : une date de dossier plus
récente que `RACY_NS` au moment où on la lit ne prouve rien (un changement dans le même « tic » la laisserait
identique), le lot est alors relu à l'appel suivant (même parade que git). Les objets rendus (`PhotoEntry`, `Plan`) sont
partagés : ne pas les modifier sur place (`update_plan` modifie sa propre copie).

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
import time
from collections.abc import Callable
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

from ..images import DETECT_MODES, RAW_EV_MAX, RAW_EXTS, RAW_WB, is_supported
from .groups import Geo, Group, PartialDate, PhotoTag, Plan, check_photo_key

PHOTO_VERSION = 1
PLAN_FILE = "plan.json"
RACY_NS = 100_000_000  # 100 ms : au-delà de la granularité des dates de fichier (tic du noyau, 10 ms au plus)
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
    stamps: dict[str, tuple[int, int]] = field(default_factory=dict)  # nom d'image → (taille, mtime_ns) à la lecture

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

    @property
    def version(self) -> str:
        """Change quand l'image source change (autre fichier, fichier remplacé) : version des URL des vignettes, que le
        navigateur garde sans revalider."""
        src = self.source_file
        size, mtime = self.stamps.get(src.name, (0, 0))
        return hashlib.sha1(f"{src.name}:{size}:{mtime}".encode()).hexdigest()[:10]


def _signature(st: os.stat_result) -> tuple[int, int, int]:
    """Identité d'un fichier lu : un remplacement (renommage) change l'inode, une écriture en place la date ou la
    taille."""
    return st.st_ino, st.st_mtime_ns, st.st_size


def _mtime(path: Path) -> tuple[int, bool]:
    """Date du dossier, et si elle est trop récente pour qu'on s'y fie (voir `RACY_NS`). L'heure est prise avant le
    `stat` : un changement postérieur au `stat` a alors forcément une date plus grande."""
    now = time.time_ns()
    mtime = path.stat().st_mtime_ns
    return mtime, now - mtime < RACY_NS


@dataclass
class _Lot:
    """Ce que l'index sait d'un lot, valable tant que la date du dossier vaut `mtime`."""

    mtime: int
    racy: bool  # date trop récente à la lecture : relire au prochain appel
    photos: dict[str, PhotoEntry]  # nom de base → photo, dans l'ordre des noms de fichier
    json_sigs: dict[str, tuple[int, int, int]]  # nom de base → signature du JSON lu (absent : pas de JSON)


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
        self._lock = threading.RLock()  # index en mémoire
        self._write_lock = threading.RLock()  # écritures des JSON et du plan, une à la fois
        self._root_mtime: int | None = None  # None : liste des lots à relire
        self._names: list[str] = []
        self._lots: dict[str, _Lot] = {}
        self._ids: dict[str, str] = {}  # identifiant de photo → clé
        self._plan: tuple[tuple[int, int, int], Plan] | None = None

    def invalidate(self, lot: str | None = None) -> None:
        """Oublie ce que l'index sait d'un lot (ou de tout l'atelier) : relu au prochain appel. Pour les écritures
        faites hors d'`Atelier` dans le même processus (ouverture d'un lot, exécution du plan), en plus de la date du
        dossier."""
        with self._lock:
            if lot is None:
                self._root_mtime, self._names, self._plan = None, [], None
                self._lots.clear()
                self._ids.clear()
            else:
                self._root_mtime = None
                self._drop(lot)

    # --- lots et photos ---
    def lots(self) -> list[str]:
        """Lots présents (sous-dossiers non cachés), dans l'ordre des noms."""
        with self._lock:
            try:
                mtime, racy = _mtime(self.root)
            except (FileNotFoundError, NotADirectoryError):
                self.invalidate()
                return []
            if mtime != self._root_mtime:
                names = sorted(d.name for d in os.scandir(self.root) if not d.name.startswith(".") and d.is_dir())
                for gone in set(self._lots) - set(names):
                    self._drop(gone)
                self._root_mtime, self._names = None if racy else mtime, names
            return list(self._names)

    def _lot_dir(self, lot: str) -> Path:
        check_photo_key(f"{lot}/x")
        d = self.root / lot
        if not d.is_dir():
            raise FileNotFoundError(lot)
        return d

    def _fresh(self, lot: str) -> _Lot:
        """Le lot à jour : relu si la date de son dossier a changé. `FileNotFoundError` s'il n'existe pas."""
        check_photo_key(f"{lot}/x")
        d = self.root / lot
        with self._lock:
            try:
                mtime, racy = _mtime(d)
            except (FileNotFoundError, NotADirectoryError):
                self._drop(lot)
                raise FileNotFoundError(lot) from None
            cached = self._lots.get(lot)
            if cached is not None and cached.mtime == mtime and not cached.racy:
                return cached
            fresh = self._scan(lot, d, mtime, racy, cached)
            self._drop(lot)
            self._lots[lot] = fresh
            self._ids.update((e.id, e.key) for e in fresh.photos.values())
            return fresh

    def _drop(self, lot: str) -> None:
        old = self._lots.pop(lot, None)
        if old is not None:
            for e in old.photos.values():
                self._ids.pop(e.id, None)

    def _scan(self, lot: str, d: Path, mtime: int, racy: bool, old: _Lot | None) -> _Lot:
        """Relit le dossier d'un lot ; un JSON dont la signature n'a pas changé n'est pas relu. La date du dossier est
        prise avant la lecture : un changement pendant celle-ci fera relire le lot au prochain appel."""
        files: list[tuple[str, os.DirEntry]] = []
        jsons: dict[str, tuple[int, int, int]] = {}
        with os.scandir(d) as it:
            for de in it:
                if de.name.startswith(".") or not de.is_file():
                    continue
                if de.name.endswith(".json"):
                    jsons[de.name[: -len(".json")]] = _signature(de.stat())
                elif is_supported(Path(de.name)):
                    files.append((de.name, de))
        by_stem: dict[str, list[Path]] = {}
        stamps: dict[str, dict[str, tuple[int, int]]] = {}
        for name, de in sorted(files, key=lambda f: f[0]):
            p = d / name
            st = de.stat()
            by_stem.setdefault(p.stem, []).append(p)
            stamps.setdefault(p.stem, {})[name] = (st.st_size, st.st_mtime_ns)
        photos: dict[str, PhotoEntry] = {}
        sigs: dict[str, tuple[int, int, int]] = {}
        for stem, images in by_stem.items():
            entry = PhotoEntry(lot, stem, images, d / f"{stem}.json", stamps=stamps[stem])
            sig = jsons.get(stem)
            if sig is not None:
                sigs[stem] = sig
                prev = old.photos.get(stem) if old else None
                if prev is not None and old is not None and old.json_sigs.get(stem) == sig:
                    entry.data, entry.error = prev.data, prev.error
                else:
                    self._read_json(entry)
            photos[stem] = entry
        return _Lot(mtime, racy, photos, sigs)

    @staticmethod
    def _read_json(entry: PhotoEntry) -> None:
        try:
            data = _load(entry.json_path, PhotoFile)
        except InvalidFile as e:
            entry.error = e.reason
        else:
            if data is not None:
                entry.data = data

    def photos(self, lot: str) -> list[PhotoEntry]:
        """Photos d'un lot (images regroupées par nom de base), avec leur JSON."""
        return list(self._fresh(lot).photos.values())

    def photo(self, key: str) -> PhotoEntry:
        """Une photo par sa clé `<lot>/<nom de base>` ; `FileNotFoundError` si aucune image ne lui correspond."""
        lot, stem = check_photo_key(key).split("/")
        entry = self._fresh(lot).photos.get(stem)
        if entry is None:
            raise FileNotFoundError(key)
        return entry

    def find(self, uid: str) -> PhotoEntry:
        """Une photo par son identifiant (`photo_id`) ; `FileNotFoundError` si aucune ne correspond. Coût : un `stat`
        par lot."""
        with self._lock:
            for lot in self.lots():
                try:
                    self._fresh(lot)
                except (ValueError, FileNotFoundError):
                    continue
            key = self._ids.get(uid)
            if key is None:
                raise FileNotFoundError(uid)
            return self.photo(key)

    def write_photo(self, key: str, data: PhotoFile) -> PhotoEntry:
        """Écrit le JSON d'une photo ; `InvalidFile` si le JSON en place est illisible (jamais écrasé)."""
        with self._write_lock:
            entry = self.photo(key)
            if entry.error:
                raise InvalidFile(entry.json_path, entry.error)
            data = PhotoFile.model_validate(data.model_dump())  # revalide une instance modifiée
            d = entry.json_path.parent
            before, _ = _mtime(d)
            write_json_atomic(entry.json_path, data.model_dump(mode="json"))
            sig, (after, _) = _signature(entry.json_path.stat()), _mtime(d)
            new = replace(entry, data=data, error=None)
            with self._lock:
                cached = self._lots.get(entry.lot)
                if cached is not None and entry.stem in cached.photos:
                    cached.photos[entry.stem] = new
                    cached.json_sigs[entry.stem] = sig
                    # Rien d'autre n'a changé dans le dossier : l'index reste valable. La date relevée juste après
                    # notre propre écriture est fiable (les écritures concurrentes du processus appellent
                    # `invalidate`) ; la règle de `RACY_NS` ne vaut que pour une relecture.
                    if cached.mtime == before:
                        cached.mtime = after
            return new

    # --- plan ---
    def read_plan(self) -> Plan:
        """Plan des groupes ; vide s'il n'existe pas encore ; `InvalidFile` s'il est illisible. Partagé : à ne pas
        modifier (voir `update_plan`)."""
        try:
            sig = _signature(self.plan_file.stat())
        except FileNotFoundError:
            return Plan().freeze()
        with self._lock:
            if self._plan is not None and self._plan[0] == sig:
                return self._plan[1]
        plan = (_load(self.plan_file, Plan) or Plan()).freeze()
        with self._lock:
            self._plan = (sig, plan)
        return plan

    def write_plan(self, plan: Plan) -> Plan:
        with self._write_lock:
            return self._write_plan(plan)

    def update_plan(self, change: Callable[[Plan], Plan | None]) -> Plan:
        """Lit (sur le disque : `change` modifie sa propre copie), modifie (`change` modifie le plan sur place ou en
        rend un nouveau), revalide et écrit, sous verrou."""
        with self._write_lock:
            plan = _load(self.plan_file, Plan) or Plan()
            return self._write_plan(change(plan) or plan)

    def _write_plan(self, plan: Plan) -> Plan:
        plan = Plan.model_validate(plan.model_dump()).freeze()  # revalide après modification sur place
        write_json_atomic(self.plan_file, plan.model_dump(mode="json"))
        with self._lock:
            self._plan = (_signature(self.plan_file.stat()), plan)
        return plan
