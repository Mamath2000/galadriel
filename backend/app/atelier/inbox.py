"""Ouverture d'un lot : boîte d'arrivée → atelier.

- **Un sous-dossier d'`inbox` = un lot** ; les fichiers posés à la racine forment un lot nommé `<YYYY-MM-DD HH:MM>`
  à l'ouverture.
- Ouvrir un lot **déplace ses fichiers** dans `GALADRIEL_ATELIER/<lot>/`, fichier par fichier : lien dur puis
  suppression (même système de fichiers), sinon copie, `fsync`, contrôle de taille, puis suppression (deux montages
  Docker distincts). Le dossier d'`inbox` est supprimé une fois vide.
- **Lot déjà présent dans l'atelier** : les fichiers s'y ajoutent (fichiers arrivés après une première ouverture).
  Un fichier dont le nom existe déjà change de nom de base avec toute sa photo : `a.jpg` + `a.dng` → `a (2).jpg` +
  `a (2).dng`.
- **Fichiers incomplets laissés dans `inbox`**, repris à l'ouverture suivante : modifiés depuis moins de
  `stable_seconds` (date de modification ou de changement d'état, renommage compris), temporaires Syncthing, image
  illisible (JPEG et autres : décodage réduit ; RAW TIFF : données entièrement présentes).
- Fichiers non pris en charge : déplacés avec le lot et signalés. Les `.json` restent dans `inbox` (nom réservé aux
  JSON des photos). Les sous-dossiers d'un lot sont signalés et laissés en place ; les fichiers cachés sont ignorés.
"""

from __future__ import annotations

import errno
import hashlib
import os
import re
import shutil
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

import tifffile
from PIL import Image

from ..images import RAW_EXTS, is_supported
from .files import Atelier
from .groups import check_photo_key

STABLE_SECONDS = 30
Progress = Callable[[str, int, int], None]  # étape, fait, total
_SYNCTHING_TMP = re.compile(r"^(\.syncthing\..+|~syncthing~.+)\.tmp$")
ROOT_LOT = ""
# Marqueur d'un dossier Syncthing : un dossier de téléphone (homelab#471) reste en place une fois vidé.
SYNC_MARKER = ".stfolder"  # fichiers posés à la racine de la boîte d'arrivée


def lot_id(name: str) -> str:
    return hashlib.sha1(f"lot:{name}".encode()).hexdigest()[:16]


@dataclass
class Pending:
    name: str
    reason: str


@dataclass
class InboxLot:
    """Un lot de la boîte d'arrivée. `name` vide = fichiers de la racine."""

    name: str
    path: Path
    ready: list[Path] = field(default_factory=list)  # fichiers à déplacer (images et non pris en charge)
    pending: list[Pending] = field(default_factory=list)
    unsupported: list[str] = field(default_factory=list)
    subfolders: list[str] = field(default_factory=list)
    error: str | None = None  # nom de lot inutilisable

    @property
    def id(self) -> str:
        return lot_id(self.name)

    @property
    def photos(self) -> int:
        """Photos prêtes : images regroupées par nom de base (RAW + JPEG = une photo)."""
        return len({p.stem for p in self.ready if is_supported(p)})

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "name": self.name or None,
            "photos": self.photos,
            "files": len(self.ready),
            "pending": [{"name": p.name, "reason": p.reason} for p in self.pending],
            "unsupported": self.unsupported,
            "subfolders": self.subfolders,
            "error": self.error,
        }


@dataclass
class OpenResult:
    lot: str
    merged: bool  # lot déjà présent dans l'atelier
    moved: list[str]
    renamed: dict[str, str]
    checked: InboxLot  # le lot vérifié à l'ouverture : en attente, non pris en charge, sous-dossiers

    def to_dict(self) -> dict:
        c = self.checked.to_dict()
        return {
            "lot": self.lot,
            "merged": self.merged,
            "moved": len(self.moved),
            "photos": self.checked.photos,
            "renamed": self.renamed,
            "pending": c["pending"],  # laissés dans la boîte d'arrivée, repris à l'ouverture suivante
            "unsupported": c["unsupported"],
            "subfolders": c["subfolders"],
        }


def readable(path: Path) -> bool:
    """Image complète et lisible, sans la décoder entièrement quand c'est évitable."""
    try:
        if path.suffix.lower() not in RAW_EXTS:
            with Image.open(path) as img:
                img.draft("RGB", (256, 256))  # JPEG : décodage réduit, mais tout le flux est lu
                img.load()
            return True
        return _raw_complete(path)
    except Exception:  # tout échec de lecture = fichier à reprendre plus tard
        return False


def _raw_complete(path: Path) -> bool:
    """RAW TIFF (DNG, NEF, CR2…) : toutes les données référencées sont dans le fichier. Autres RAW : supposé complet."""
    size = path.stat().st_size
    try:
        tif = tifffile.TiffFile(path)
    except tifffile.TiffFileError:
        return path.suffix.lower() not in {".dng", ".nef", ".cr2", ".arw"}  # formats TIFF : illisible = incomplet
    with tif:
        stack = list(tif.pages)
        while stack:
            pg = stack.pop()
            for off, count in zip(pg.dataoffsets, pg.databytecounts, strict=False):
                if off + count > size:
                    return False
            if getattr(pg, "subifds", None):
                stack.extend(pg.pages)
    return True


class Inbox:
    def __init__(
        self,
        root: Path,
        atelier: Atelier,
        stable_seconds: float = STABLE_SECONDS,
        clock: Callable[[], float] = time.time,
    ):
        self.root = root
        self.atelier = atelier
        self.stable_seconds = stable_seconds
        self.clock = clock
        self._lock = threading.Lock()

    # --- lots à ouvrir ---
    def lots(self, check: bool = False) -> list[InboxLot]:
        """Lots de la boîte d'arrivée. `check` : vérifie aussi que les images sont lisibles (plus lent)."""
        if not self.root.is_dir():
            return []
        out: list[InboxLot] = []
        root = self._lot(ROOT_LOT, self.root, check, top=True)
        if root.ready or root.pending or root.unsupported:
            out.append(root)
        for d in sorted(self.root.iterdir()):
            if d.is_dir() and not d.name.startswith("."):
                lot = self._lot(d.name, d, check)
                if (d / SYNC_MARKER).exists() and not (lot.ready or lot.pending or lot.unsupported or lot.subfolders):
                    continue  # dossier d'un téléphone (Syncthing), vide en attendant les prochains scans
                out.append(lot)
        return out

    def lot(self, lid: str, check: bool = False) -> InboxLot:
        for lot in self.lots(check):
            if lot.id == lid:
                return lot
        raise FileNotFoundError(lid)

    def _lot(self, name: str, path: Path, check: bool, top: bool = False) -> InboxLot:
        lot = InboxLot(name, path)
        if name:
            try:
                check_photo_key(f"{name}/x")
            except ValueError:
                lot.error = "nom de lot invalide"
        now = self.clock()
        for p in sorted(path.iterdir()):
            if _SYNCTHING_TMP.match(p.name):
                lot.pending.append(Pending(p.name, "réception Syncthing en cours"))
                continue
            if p.name.startswith("."):
                continue
            if p.is_dir():
                if not top:
                    lot.subfolders.append(p.name)
                continue
            if not p.is_file():
                continue
            st = p.stat()
            if now - max(st.st_mtime, st.st_ctime) < self.stable_seconds:
                lot.pending.append(Pending(p.name, "en cours d'écriture"))
            elif not is_supported(p):
                lot.unsupported.append(p.name)
                if p.suffix.lower() != ".json":
                    lot.ready.append(p)
            elif check and not readable(p):
                lot.pending.append(Pending(p.name, "image illisible ou incomplète"))
            else:
                lot.ready.append(p)
        return lot

    # --- ouverture ---
    def openable(self, lid: str) -> InboxLot:
        """Le lot, sans vérifier ses images : `FileNotFoundError` s'il n'existe plus, `ValueError` s'il n'y a rien à
        ouvrir (contrôle rapide, avant de lancer l'ouverture en tâche de fond)."""
        lot = self.lot(lid)
        if lot.error:
            raise ValueError(lot.error)
        if not lot.ready:
            raise ValueError("rien à ouvrir : fichiers en cours de réception ou illisibles")
        return lot

    def open(self, lid: str, progress: Progress | None = None) -> OpenResult:
        """Déplace les fichiers prêts du lot dans l'atelier. `FileNotFoundError` si le lot n'existe plus,
        `ValueError` s'il n'y a rien à ouvrir. `progress(étape, fait, total)` : `check` (images lues une à une, celles
        de ce lot seulement), puis `move` (homelab#475)."""
        progress = progress or (lambda *_: None)
        with self._lock:
            lot = self.openable(lid)
            files, lot.ready = lot.ready, []
            unsupported = set(lot.unsupported)
            for i, p in enumerate(files):
                if p.name in unsupported or readable(p):
                    lot.ready.append(p)
                else:
                    lot.pending.append(Pending(p.name, "image illisible ou incomplète"))
                progress("check", i + 1, len(files))
            if not lot.ready:
                raise ValueError("rien à ouvrir : fichiers en cours de réception ou illisibles")
            name = lot.name or datetime.fromtimestamp(self.clock()).strftime("%Y-%m-%d %H:%M")
            dest = self.atelier.root / name
            merged = dest.is_dir()
            dest.mkdir(parents=True, exist_ok=True)
            renamed = _plan_names(lot.ready, dest)
            moved: list[str] = []
            for i, src in enumerate(lot.ready):
                target = renamed.get(src.name, src.name)
                _move(src, dest / target)
                moved.append(target)
                progress("move", i + 1, len(lot.ready))
            if lot.name:
                _remove_if_empty(lot.path)
            return OpenResult(name, merged, moved, renamed, lot)


def _plan_names(files: list[Path], dest: Path) -> dict[str, str]:
    """Nouveau nom des fichiers en conflit : toute la photo (même nom de base) change de nom de base."""
    existing = {p.name for p in dest.iterdir()}
    taken = {Path(n).stem for n in existing} | {p.stem for p in files}
    by_stem: dict[str, list[Path]] = {}
    for p in files:
        by_stem.setdefault(p.stem, []).append(p)
    out: dict[str, str] = {}  # seulement les fichiers renommés
    for stem, group in by_stem.items():
        if not any(p.name in existing for p in group):
            continue
        n = 2
        while f"{stem} ({n})" in taken:
            n += 1
        new = f"{stem} ({n})"
        taken.add(new)
        for p in group:
            out[p.name] = f"{new}{p.suffix}"
    return out


def _move(src: Path, dest: Path) -> None:
    """Déplace sans jamais écraser : lien dur + suppression, sinon copie vérifiée + suppression."""
    try:
        os.link(src, dest)
    except FileExistsError:
        raise
    except OSError as e:
        if e.errno not in (errno.EXDEV, errno.EPERM, errno.ENOTSUP, errno.EOPNOTSUPP, errno.EMLINK):
            raise
        _copy(src, dest)
    src.unlink()


def _copy(src: Path, dest: Path) -> None:
    fo = open(dest, "xb")  # FileExistsError avant toute écriture : la cible n'est jamais touchée
    try:
        with open(src, "rb") as fi, fo:
            shutil.copyfileobj(fi, fo, 1024 * 1024)
            fo.flush()
            os.fsync(fo.fileno())
        shutil.copystat(src, dest)
        if dest.stat().st_size != src.stat().st_size:
            raise OSError(f"copie incomplète : {dest}")
    except BaseException:
        dest.unlink(missing_ok=True)
        raise


def _remove_if_empty(path: Path) -> None:
    try:
        path.rmdir()
    except OSError:
        pass  # reste des fichiers en attente, cachés ou des sous-dossiers
