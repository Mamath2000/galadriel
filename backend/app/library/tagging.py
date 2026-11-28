"""Écriture des tags dans les fichiers de la bibliothèque, puis dans l'index.

Les fichiers sont la référence (le scan relit leurs tags) : un tag n'existe que s'il est écrit dans le fichier.

- JPEG, PNG, TIFF, WebP : XMP écrit **dans le fichier** ;
- RAW, ou photo qui a déjà un XMP annexe : XMP **annexe** (créé au besoin, `photo.xmp`), le RAW n'est jamais touché.

Champs écrits : `XMP-dc:Subject` (le nom), `XMP-lr:HierarchicalSubject` (`Personnes|Paul`, `Lieux|Bretagne`, le nom
seul pour un thème) et, dans les fichiers, `IPTC:Keywords`. Le scanner relit exactement ces champs (`parse_tags`).
exiftool écrit dans un fichier temporaire puis le substitue : un fichier n'est jamais à moitié écrit. Après écriture,
chaque fichier est relu ; l'index ne reprend que ce que le fichier contient vraiment.
"""

from __future__ import annotations

import os
import threading
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath

from sqlalchemy import exists, select
from sqlalchemy.orm import Session

from ..db import Database
from ..db.models import AlbumTag, Photo, PhotoTag, Tag, TagCategory
from ..images import RAW_EXTS
from .exiftool import ExifTool
from .scanner import merge_sidecar, parse_tags, photo_search_text

BATCH = 200
MAX_PHOTOS = 5000
ROOTS = {TagCategory.PERSON: "Personnes", TagCategory.PLACE: "Lieux"}
# Une écriture à la fois (et pas pendant un scan) : voir library.job et l'API.
WRITE_LOCK = threading.Lock()


class TagError(ValueError):
    pass


def check_name(name: str) -> str:
    name = " ".join(name.split())
    if not name or len(name) > 100 or "|" in name or "," in name:
        raise TagError(f"nom de tag invalide : {name!r} (1 à 100 caractères, sans « | » ni « , »)")
    return name


def hierarchical(category: TagCategory, name: str) -> str:
    root = ROOTS.get(category)
    return f"{root}|{name}" if root else name


def _args(add: list[tuple[TagCategory, str]], remove: list[tuple[TagCategory, str]], iptc: bool) -> list[str]:
    """Options exiftool : retrait (`-=`) puis ajout ; `-=` avant `+=` évite les doublons."""
    args: list[str] = []
    for op, tags in (("-=", remove), ("+=", add)):
        for category, name in tags:
            fields = [("XMP-dc:Subject", name), ("XMP-lr:HierarchicalSubject", hierarchical(category, name))]
            if iptc:
                fields.append(("IPTC:Keywords", name))
            for tag, value in fields:
                if op == "+=":
                    args.append(f"-{tag}-={value}")
                args.append(f"-{tag}{op}{value}")
    if iptc:
        args.append("-codedcharacterset=utf8")
    return args


def find_sidecar(src: Path, raw_name: str | None) -> Path | None:
    """XMP annexe existant d'une photo, avec les mêmes noms que le scanner (`x.xmp`, `x.jpg.xmp`, `x.dng.xmp`)."""
    try:
        names = {n.lower(): n for n in os.listdir(src.parent)}
    except OSError:
        return None
    for cand in (f"{src.stem.lower()}.xmp", f"{src.name.lower()}.xmp", f"{(raw_name or '').lower()}.xmp"):
        if cand in names:
            return src.parent / names[cand]
    return None


@dataclass
class Target:
    photo_id: int
    uid: str
    src: Path
    sidecar: Path | None  # où écrire si annexe (existant ou à créer)
    create_sidecar: bool = False


@dataclass
class TagResult:
    photos: int = 0
    updated: int = 0
    failed: list[dict] = field(default_factory=list)

    def as_dict(self) -> dict:
        return {"photos": self.photos, "updated": self.updated, "failed": self.failed}


def plan(library: Path, photos: list[Photo]) -> list[Target]:
    out = []
    for p in photos:
        src = library / p.rel_path
        raw_name = p.raw_path.rsplit("/", 1)[-1] if p.raw_path else None
        side = find_sidecar(src, raw_name)
        if side is not None:
            out.append(Target(p.id, p.uid, src, side))
        elif src.suffix.lower() in RAW_EXTS:
            out.append(Target(p.id, p.uid, src, src.with_suffix(".xmp"), create_sidecar=True))
        else:
            out.append(Target(p.id, p.uid, src, None))
    return out


def apply_tags(
    db: Database,
    library: Path,
    photo_ids: list[int],
    add: list[tuple[TagCategory, str]],
    remove: list[tuple[TagCategory, str]],
    exiftool: str = "exiftool",
) -> TagResult:
    """Ajoute et retire des tags sur des photos : fichiers d'abord, relus, puis index."""
    add = sorted({(c, check_name(n)) for c, n in add})
    remove = sorted({(c, check_name(n)) for c, n in remove} - set(add))
    if not add and not remove:
        raise TagError("aucun tag à ajouter ni à retirer")
    if len(photo_ids) > MAX_PHOTOS:
        raise TagError(f"au plus {MAX_PHOTOS} photos à la fois")
    result = TagResult(photos=len(photo_ids))
    if not photo_ids:
        return result
    if not WRITE_LOCK.acquire(blocking=False):
        raise BlockingIOError("une écriture est déjà en cours")
    try:
        with db.session() as s:
            photos = list(s.scalars(select(Photo).where(Photo.id.in_(photo_ids))))
            targets = plan(library, photos)
        with ExifTool(exiftool) as et:
            for i in range(0, len(targets), BATCH):
                _batch(db, et, targets[i : i + BATCH], add, remove, result)
        with db.session() as s:
            _drop_orphans(s, [n for _, n in remove])
    finally:
        WRITE_LOCK.release()
    return result


def _batch(db: Database, et: ExifTool, targets: list[Target], add, remove, result: TagResult) -> None:
    embedded = [t for t in targets if t.sidecar is None and t.src.is_file()]
    existing_side = [t for t in targets if t.sidecar is not None and not t.create_sidecar]
    new_side = [t for t in targets if t.create_sidecar and t.src.is_file()]
    missing = [t for t in targets if t not in embedded + existing_side + new_side]
    for t in missing:
        result.failed.append({"uid": t.uid, "error": "fichier absent de la bibliothèque"})

    if embedded:
        et.run(["-overwrite_original", *_args(add, remove, iptc=True), *(str(t.src) for t in embedded)])
    if existing_side:
        et.run(["-overwrite_original", *_args(add, remove, iptc=False), *(str(t.sidecar) for t in existing_side)])
    if new_side:
        # XMP annexe créé à partir du XMP du RAW (s'il en a), plus les tags : `-o %d%f.xmp` = même dossier, même nom.
        et.run(["-o", "%d%f.xmp", *_args(add, [], iptc=False), *(str(t.src) for t in new_side)])

    # Relecture : l'index reprend ce que les fichiers contiennent réellement.
    written = embedded + existing_side + new_side
    metas = et.read([t.src for t in written])
    side_paths = [t.sidecar for t in written if t.sidecar is not None]
    sides = dict(zip(side_paths, et.read(side_paths), strict=True))
    with db.session() as s:
        cache: dict[tuple[TagCategory, str], Tag] = {}
        for t, meta in zip(written, metas, strict=True):
            merged = merge_sidecar(meta, sides.get(t.sidecar, {}) if t.sidecar else {})
            tags = parse_tags(merged)
            if not set(add) <= tags or tags & set(remove):
                result.failed.append({"uid": t.uid, "error": "écriture non vérifiée (fichier en lecture seule ?)"})
                continue
            p = s.get(Photo, t.photo_id)
            p.tags = [_tag(s, c, n, cache) for c, n in sorted(tags)]
            p.search_text = photo_search_text(p, PurePosixPath(p.rel_path))
            st = t.src.stat()
            p.size, p.mtime_ns = st.st_size, st.st_mtime_ns
            if t.sidecar is not None and t.sidecar.is_file():
                p.sidecar_mtime_ns = t.sidecar.stat().st_mtime_ns
            result.updated += 1


def _tag(s: Session, category: TagCategory, name: str, cache: dict) -> Tag:
    key = (category, name)
    if key not in cache:
        tag = s.scalar(select(Tag).where(Tag.category == category, Tag.name == name))
        if tag is None:
            tag = Tag(category=category, name=name)
            s.add(tag)
            s.flush()
        cache[key] = tag
    return cache[key]


def _drop_orphans(s: Session, names: list[str]) -> None:
    if not names:
        return
    for tag in s.scalars(select(Tag).where(Tag.name.in_(names))):
        used = s.scalar(select(exists().where(PhotoTag.tag_id == tag.id))) or s.scalar(
            select(exists().where(AlbumTag.tag_id == tag.id))
        )
        if not used:
            s.delete(tag)
