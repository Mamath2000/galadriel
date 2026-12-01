"""API de consultation de la bibliothèque : `/api/library/*`.

Requêtes portables SQLite / PostgreSQL : `GROUP BY` sur `year` / `month`, `ROW_NUMBER() OVER` (SQL standard)
pour les photos de couverture, pagination par curseur sur (`taken_at`, `id`), recherche par `LIKE` sur un texte
normalisé au scan.
"""

from __future__ import annotations

import base64
import os
import threading
from collections.abc import Callable
from datetime import date, datetime
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import FileResponse, Response
from PIL import Image
from pydantic import BaseModel, Field
from sqlalchemy import Select, and_, exists, func, or_, select
from sqlalchemy.orm import Session, joinedload, selectinload

from ..db import Database, queries
from ..db.models import Album, AlbumMatch, DatePrecision, Favorite, Folder, Photo, PhotoTag, Tag, TagCategory
from ..images import load_image
from . import search, thumbs, writer
from .job import ScanJob

COVERS_PER_YEAR = 4
COVERS_PER_MONTH = 3
SUGGESTIONS = 8
# Miniatures et images changent seulement quand le fichier change (rescan) : un jour de cache, puis revalidation (ETag).
CACHE = "public, max-age=86400"
# Formats affichés tels quels par les navigateurs ; les autres (RAW, TIFF) sont développés une fois en JPEG.
BROWSER_EXTS = {".jpg", ".jpeg", ".png", ".webp"}
PREVIEW_SIDE = 2560


def _covers(s: Session, key, where, n: int) -> dict:
    """Jusqu'à `n` photos par valeur de `key`, choisies de façon stable (ordre du hash : un échantillon étalé)."""
    rn = func.row_number().over(partition_by=key, order_by=Photo.uid).label("rn")
    sub = select(key.label("k"), Photo.uid, rn).where(where).subquery()
    out: dict = {}
    for row in s.execute(select(sub.c.k, sub.c.uid).where(sub.c.rn <= n).order_by(sub.c.k, sub.c.rn)):
        out.setdefault(row.k, []).append(row.uid)
    return out


def _cursor_encode(key: str, pid: int) -> str:
    return base64.urlsafe_b64encode(f"{key}|{pid}".encode()).decode().rstrip("=")


def _cursor_decode(cursor: str) -> tuple[str, int]:
    try:
        raw = base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)).decode()
        key, pid = raw.rsplit("|", 1)
        return key, int(pid)
    except ValueError:
        raise HTTPException(422, "curseur invalide") from None


def _photo_item(p: Photo) -> dict:
    return {
        "uid": p.uid,
        "name": p.rel_path.rsplit("/", 1)[-1],  # nom du fichier (ordre d'un dossier, homelab#422)
        "taken_at": p.taken_at.isoformat() if p.taken_at else None,
        "precision": p.date_precision.value if p.date_precision else None,
        "width": p.width,
        "height": p.height,
        "folder_id": p.folder_id,
        "folder": p.folder.name,
    }


def _view_filters(place: bool, imprecise: bool, favorites: bool) -> list:
    """Filtres de la chronologie, partagés par la liste de photos et les comptes d'une année.

    - `place` : un lieu saisi ou des coordonnées GPS ;
    - `imprecise` : date connue à l'année ou au mois seulement (« date à préciser ») ;
    - `favorites` : photos favorites.
    """
    cond = []
    if place:
        cond.append(or_(Photo.place.is_not(None), Photo.lat.is_not(None)))
    if imprecise:
        cond.append(Photo.date_precision.in_([DatePrecision.YEAR, DatePrecision.MONTH]))
    if favorites:
        cond.append(exists().where(Favorite.photo_id == Photo.id))
    return cond


def _page(s: Session, q: Select, cursor: str | None, limit: int, sort: str = "date") -> dict:
    """Une page de photos ; `next` reprend après la dernière.

    Tri `date` : datées d'abord (taken_at, id), puis sans date (id). Tri `name` : chemin relatif (rel_path, id).
    """
    if cursor:
        key, pid = _cursor_decode(cursor)
        if sort == "name":
            q = q.where(or_(Photo.rel_path > key, and_(Photo.rel_path == key, Photo.id > pid)))
        elif not key:
            q = q.where(Photo.taken_at.is_(None), Photo.id > pid)
        else:
            try:
                when = datetime.fromisoformat(key)
            except ValueError:
                raise HTTPException(422, "curseur invalide") from None
            q = q.where(
                or_(Photo.taken_at > when, and_(Photo.taken_at == when, Photo.id > pid), Photo.taken_at.is_(None))
            )
    order = (Photo.rel_path, Photo.id) if sort == "name" else (Photo.taken_at.is_(None), Photo.taken_at, Photo.id)
    items = list(s.scalars(q.options(joinedload(Photo.folder)).order_by(*order).limit(limit + 1)))
    nxt = None
    if len(items) > limit:
        last = items[limit - 1]
        key = last.rel_path if sort == "name" else (last.taken_at.isoformat() if last.taken_at else "")
        nxt = _cursor_encode(key, last.id)
    return {"items": [_photo_item(p) for p in items[:limit]], "next": nxt}


def _in_folder(s: Session, folder_id: int):
    f = s.get(Folder, folder_id)
    if f is None:
        raise HTTPException(404, "dossier introuvable")
    if not f.rel_path:
        return None  # racine : toute la bibliothèque
    sub = select(Folder.id).where(or_(Folder.id == f.id, Folder.rel_path.like(f"{f.rel_path}/%")))
    return Photo.folder_id.in_(sub)


def _etag(st: os.stat_result) -> str:
    return f'"{st.st_mtime_ns:x}-{st.st_size:x}"'


def _file(path: Path, request: Request, media_type: str | None = None, filename: str | None = None) -> Response:
    st = path.stat()
    headers = {"Cache-Control": CACHE, "ETag": _etag(st)}
    if headers["ETag"] in request.headers.get("if-none-match", ""):
        return Response(status_code=304, headers=headers)
    return FileResponse(path, media_type=media_type, headers=headers, filename=filename)


class TagRef(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    category: TagCategory = TagCategory.THEME


class TagRequest(BaseModel):
    uids: list[str] | None = Field(None, max_length=writer.MAX_PHOTOS)
    folder: int | None = None
    add: list[TagRef] = []
    remove: list[TagRef] = []


def _proposal(lo: datetime, hi: datetime) -> str:
    """Date à proposer pour un dossier dont les photos datées vont de `lo` à `hi` : la précision commune à toutes."""
    if (lo.year, lo.month, lo.day) == (hi.year, hi.month, hi.day):
        return lo.strftime("%Y-%m-%d")
    if (lo.year, lo.month) == (hi.year, hi.month):
        return lo.strftime("%Y-%m")
    return str(lo.year)


class BatchEdit(BaseModel):
    """Date et lieu de plusieurs photos ou d'un dossier entier : absent = inchangé, `null` ou "" = effacé."""

    uids: list[str] | None = Field(None, max_length=writer.MAX_PHOTOS)
    folder: int | None = None
    direct: bool = Field(False, description="avec `folder` : ce dossier seulement, sans ses sous-dossiers")
    date: str | None = Field(None, description="AAAA, AAAA-MM, AAAA-MM-JJ ou AAAA-MM-JJ HH:MM")
    place: str | None = Field(None, max_length=255)
    keep_dates: bool = Field(True, description="ne pas toucher aux photos qui ont déjà une date")
    keep_places: bool = Field(False, description="ne pas toucher aux photos qui ont déjà un lieu")


class PhotoEdit(BaseModel):
    """Champs modifiés d'une photo : absent = inchangé, `null` ou "" = effacé."""

    date: str | None = Field(None, description="AAAA, AAAA-MM, AAAA-MM-JJ ou AAAA-MM-JJ HH:MM")
    place: str | None = Field(None, max_length=255)
    description: str | None = Field(None, max_length=2000)


class AlbumRule(BaseModel):
    """Règle d'un album : des tags existants (tous ou l'un d'eux), période facultative en années."""

    match: AlbumMatch = AlbumMatch.ALL
    tags: list[int] = Field(min_length=1, max_length=20)
    year_from: int | None = Field(None, ge=1800, le=2100)
    year_to: int | None = Field(None, ge=1800, le=2100)


class AlbumBody(AlbumRule):
    name: str = Field(min_length=1, max_length=100)


def _period(rule: AlbumRule) -> tuple[date | None, date | None]:
    if rule.year_from and rule.year_to and rule.year_from > rule.year_to:
        raise HTTPException(422, "période : « de » après « à »")
    return (
        date(rule.year_from, 1, 1) if rule.year_from else None,
        date(rule.year_to, 12, 31) if rule.year_to else None,
    )


def _rule(s: Session, rule: AlbumRule):
    ids = sorted(set(rule.tags))
    found = set(s.scalars(select(Tag.id).where(Tag.id.in_(ids))))
    if found != set(ids):
        raise HTTPException(422, "tag inconnu dans la règle")
    return queries.rule_condition(ids, len(ids), rule.match, *_period(rule))


def _stats(s: Session, cond, covers: int) -> dict:
    count, first, last, folders = s.execute(
        select(
            func.count(), func.min(Photo.year), func.max(Photo.year), func.count(func.distinct(Photo.folder_id))
        ).where(cond)
    ).one()
    cover = list(s.scalars(select(Photo.uid).where(cond).order_by(Photo.uid).limit(covers)))
    return {"count": count, "cover": cover, "first_year": first, "last_year": last, "folders": folders}


def _album_out(s: Session, a: Album) -> dict:
    return {
        "id": a.id,
        "name": a.name,
        "match": a.match.value,
        "year_from": a.date_from.year if a.date_from else None,
        "year_to": a.date_to.year if a.date_to else None,
        "tags": [{"id": t.id, "name": t.name, "category": t.category.value} for t in a.tags],
        "created_at": a.created_at.isoformat() if a.created_at else None,
        **_stats(s, queries.album_condition(a), 3),
    }


def _photo_item_date(p: Photo | None) -> dict | None:
    if p is None:
        return None
    return {"taken_at": p.taken_at.isoformat(), "precision": p.date_precision.value if p.date_precision else None}


def _folder_counts(s: Session):
    """Dossiers, photos directes, photos sous-dossiers compris et nombre de sous-dossiers, en deux requêtes."""
    direct = dict(s.execute(select(Photo.folder_id, func.count()).group_by(Photo.folder_id)).all())
    rows = s.execute(select(Folder.id, Folder.parent_id, Folder.rel_path, Folder.name)).all()
    total = dict.fromkeys((f.id for f in rows), 0)
    parent_of = {f.id: f.parent_id for f in rows}
    for fid, n in direct.items():
        while fid is not None:  # remonte jusqu'à la racine
            total[fid] += n
            fid = parent_of.get(fid)
    children = dict.fromkeys((f.id for f in rows), 0)
    for f in rows:
        if f.parent_id is not None:
            children[f.parent_id] += 1
    return rows, direct, total, children


def create_router(
    db: Database,
    library: Path,
    thumbs_root: Path,
    previews: Path,
    scan_job: ScanJob | None = None,
    journal: Callable[[str | None, str], writer.Journal] | None = None,
) -> APIRouter:
    """`journal(utilisateur, résumé)` : inscrit les modifications de métadonnées au journal des opérations, pour
    pouvoir les annuler (library.ops, homelab#423)."""
    r = APIRouter(prefix="/api/library", tags=["bibliothèque"])
    preview_lock = threading.Lock()

    def journal_for(request: Request, summary: str) -> writer.Journal | None:
        if journal is None:
            return None
        user = getattr(request.state, "user", None)
        return journal(user.username if user else None, summary)

    def get_photo(s: Session, uid: str) -> Photo:
        p = s.scalar(select(Photo).where(Photo.uid == uid)) if uid.isalnum() and len(uid) == 16 else None
        if p is None:
            raise HTTPException(404, "photo introuvable")
        return p

    def source_of(p: Photo) -> Path:
        path = (library / p.rel_path).resolve()
        if not path.is_relative_to(library.resolve()) or not path.is_file():
            raise HTTPException(404, "fichier absent de la bibliothèque (rescan nécessaire ?)")
        return path

    @r.get("/summary")
    def summary():
        with db.session() as s:
            total = s.scalar(select(func.count()).select_from(Photo)) or 0
            no_date = s.scalar(select(func.count()).select_from(Photo).where(Photo.year.is_(None))) or 0
            favorites = s.scalar(select(func.count()).select_from(Favorite)) or 0
            years = s.execute(select(func.min(Photo.year), func.max(Photo.year))).one()
            albums = [{"id": a.id, "name": a.name} for a in s.scalars(select(Album).order_by(Album.name))]
        return {
            "total": total,
            "no_date": no_date,
            "favorites": favorites,
            "first_year": years[0],
            "last_year": years[1],
            "albums": albums,
        }

    @r.get("/years")
    def years():
        """Années avec leur nombre de photos, la répartition par mois (frise) et 4 photos de couverture."""
        with db.session() as s:
            rows = s.execute(
                select(Photo.year, Photo.month, func.count())
                .where(Photo.year.is_not(None))
                .group_by(Photo.year, Photo.month)
            ).all()
            covers = _covers(s, Photo.year, Photo.year.is_not(None), COVERS_PER_YEAR)
        by_year: dict[int, dict] = {}
        for year, month, n in rows:
            y = by_year.setdefault(year, {"year": year, "count": 0, "months": [0] * 12, "undated_month": 0})
            y["count"] += n
            if month:
                y["months"][month - 1] = n
            else:
                y["undated_month"] = n
        return [{**by_year[y], "cover": covers.get(y, [])} for y in sorted(by_year)]

    @r.get("/years/{year}")
    def year_detail(year: int, place: bool = False, imprecise: bool = False, favorites: bool = False):
        """Les 12 mois d'une année (nombre et 3 photos de couverture) et les photos datées de l'année seulement.

        Les filtres de la chronologie (`place`, `imprecise`, `favorites`) s'appliquent aux comptes et aux couvertures.
        """
        where = and_(Photo.year == year, *_view_filters(place, imprecise, favorites))
        with db.session() as s:
            if s.scalar(select(Photo.id).where(Photo.year == year).limit(1)) is None:
                raise HTTPException(404, "aucune photo cette année")
            month = func.coalesce(Photo.month, 0)
            rows = dict(s.execute(select(month, func.count()).where(where).group_by(month)).all())
            covers = _covers(s, month, where, COVERS_PER_MONTH)
        return {
            "year": year,
            "count": sum(rows.values()),
            "months": [{"month": m, "count": rows.get(m, 0), "cover": covers.get(m, [])} for m in range(1, 13)],
            "undated_month": {"count": rows.get(0, 0), "cover": covers.get(0, [])},
        }

    @r.get("/photos")
    def photos(
        year: int | None = None,
        month: int | None = Query(None, ge=0, le=12, description="0 = photos datées de l'année seulement"),
        folder: int | None = None,
        tag: int | None = None,
        album: int | None = None,
        undated: bool = False,
        favorites: bool = False,
        place: bool = False,
        imprecise: bool = False,
        sort: Literal["date", "name"] = "date",
        direct: bool = Query(False, description="avec `folder` : ce dossier seulement, sans ses sous-dossiers"),
        cursor: str | None = None,
        limit: int = Query(200, ge=1, le=500),
    ):
        """Photos par pages (curseur opaque `next`), dans l'ordre chronologique ou par nom (`sort=name`)."""
        q = select(Photo).where(*_view_filters(place, imprecise, favorites))
        if undated:
            q = q.where(Photo.year.is_(None))
        if year is not None:
            q = q.where(Photo.year == year)
        if month is not None:
            q = q.where(Photo.month.is_(None) if month == 0 else Photo.month == month)
        if tag is not None:
            q = q.where(exists().where(PhotoTag.photo_id == Photo.id, PhotoTag.tag_id == tag))
        with db.session() as s:
            if folder is not None and direct:
                if s.get(Folder, folder) is None:
                    raise HTTPException(404, "dossier introuvable")
                q = q.where(Photo.folder_id == folder)
            elif folder is not None and (cond := _in_folder(s, folder)) is not None:
                q = q.where(cond)
            if album is not None:
                a = s.get(Album, album)
                if a is None:
                    raise HTTPException(404, "album introuvable")
                q = q.where(queries.album_condition(a))
            return _page(s, q, cursor, limit, sort)

    @r.get("/folders")
    def folders(parent: int | None = Query(None, description="seulement les sous-dossiers directs de ce dossier")):
        """Dossiers avec leur nombre de photos : `count` (directes) et `total` (sous-dossiers compris)."""
        with db.session() as s:
            rows, direct, total, children = _folder_counts(s)
        out = [
            {
                "id": f.id,
                "parent_id": f.parent_id,
                "rel_path": f.rel_path,
                "name": f.name,
                "count": direct.get(f.id, 0),
                "total": total[f.id],
                "children": children[f.id],
            }
            for f in sorted(rows, key=lambda f: f.rel_path)
        ]
        if parent is not None:
            out = [f for f in out if f["parent_id"] == parent]
        return out

    @r.get("/folders/{folder_id}")
    def folder_detail(folder_id: int):
        """Un dossier : fil d'Ariane, sous-dossiers (total, 4 photos de couverture), tags et dates de ses photos
        (sous-dossiers compris)."""
        with db.session() as s:
            f = s.get(Folder, folder_id)
            if f is None:
                raise HTTPException(404, "dossier introuvable")
            rows, direct, total, children = _folder_counts(s)
            by_id = {r.id: r for r in rows}
            crumbs, cur = [], f.parent_id
            while cur is not None:
                crumbs.insert(0, {"id": cur, "name": by_id[cur].name, "rel_path": by_id[cur].rel_path})
                cur = by_id[cur].parent_id
            subs = []
            for c in sorted((r for r in rows if r.parent_id == f.id), key=lambda r: r.name):
                cond = _in_folder(s, c.id)
                cover = list(s.scalars(select(Photo.uid).where(cond).order_by(Photo.uid).limit(4)))
                subs.append(
                    {"id": c.id, "name": c.name, "total": total[c.id], "children": children[c.id], "cover": cover}
                )
            scope = _in_folder(s, f.id)
            where = [scope] if scope is not None else []
            n = func.count(PhotoTag.photo_id)
            tag_rows = s.execute(
                select(Tag, n)
                .join(PhotoTag, PhotoTag.tag_id == Tag.id)
                .join(Photo, Photo.id == PhotoTag.photo_id)
                .where(*where)
                .group_by(Tag.id)
                .order_by(n.desc(), Tag.name)
            ).all()
            first = s.scalar(select(Photo).where(*where, Photo.taken_at.is_not(None)).order_by(Photo.taken_at).limit(1))
            last = s.scalar(
                select(Photo).where(*where, Photo.taken_at.is_not(None)).order_by(Photo.taken_at.desc()).limit(1)
            )
        return {
            "id": f.id,
            "name": f.name,
            "rel_path": f.rel_path,
            "parent_id": f.parent_id,
            "breadcrumb": crumbs,
            "count": direct.get(f.id, 0),
            "total": total[f.id],
            "children": subs,
            "tags": [{"id": t.id, "name": t.name, "category": t.category.value, "count": c} for t, c in tag_rows],
            "first": _photo_item_date(first),
            "last": _photo_item_date(last),
        }

    @r.post("/tags/apply")
    def apply(req: TagRequest, request: Request):
        """Ajoute et retire des tags sur des photos (identifiants) ou sur tout un dossier (sous-dossiers compris).

        Les tags sont écrits dans les fichiers (XMP), relus, puis repris par l'index.
        """
        if scan_job is not None and scan_job.running:
            raise HTTPException(409, "un scan est en cours")
        if (req.uids is None) == (req.folder is None):
            raise HTTPException(422, "donner soit des photos (uids), soit un dossier (folder)")
        with db.session() as s:
            if req.folder is not None:
                cond = _in_folder(s, req.folder)
                ids = list(s.scalars(select(Photo.id).where(*([cond] if cond is not None else []))))
                where = f"du dossier « {s.get(Folder, req.folder).rel_path or 'racine'} »"
            else:
                ids = list(s.scalars(select(Photo.id).where(Photo.uid.in_(req.uids))))
                if len(ids) != len(set(req.uids)):
                    raise HTTPException(404, "photo introuvable")
                where = ""
        changes = [f"+{t.name}" for t in req.add] + [f"−{t.name}" for t in req.remove]
        summary = f"Tags {', '.join(changes)} sur {len(ids)} photo{'s' if len(ids) > 1 else ''} {where}".strip()
        try:
            result = writer.apply_tags(
                db,
                library,
                ids,
                add=[(t.category, t.name) for t in req.add],
                remove=[(t.category, t.name) for t in req.remove],
                journal=journal_for(request, summary),
            )
        except writer.WriteError as e:
            raise HTTPException(422, str(e)) from None
        except BlockingIOError as e:
            raise HTTPException(409, str(e)) from None
        return result.as_dict()

    @r.get("/undated")
    def undated_queue():
        """File « À dater » : les photos sans date, regroupées par dossier d'origine (plus nombreuses d'abord), avec 4
        photos de couverture et une piste de date d'après les photos datées du même dossier."""
        with db.session() as s:
            rows = s.execute(
                select(Folder.id, Folder.rel_path, Folder.name, func.count(Photo.id))
                .join(Photo, Photo.folder_id == Folder.id)
                .where(Photo.year.is_(None))
                .group_by(Folder.id)
                .order_by(func.count(Photo.id).desc(), Folder.rel_path)
            ).all()
            ids = [r[0] for r in rows]
            span = {
                fid: (n, lo, hi)
                for fid, n, lo, hi in s.execute(
                    select(Photo.folder_id, func.count(), func.min(Photo.taken_at), func.max(Photo.taken_at))
                    .where(Photo.folder_id.in_(ids), Photo.year.is_not(None))
                    .group_by(Photo.folder_id)
                )
            }
            covers: dict[int, list[str]] = {fid: [] for fid in ids}
            for fid, uid in s.execute(
                select(Photo.folder_id, Photo.uid)
                .where(Photo.folder_id.in_(ids), Photo.year.is_(None))
                .order_by(Photo.uid)
            ):
                if len(covers[fid]) < 4:
                    covers[fid].append(uid)
            groups = []
            for fid, rel, name, n in rows:
                hint = None
                if fid in span:
                    dated, lo, hi = span[fid]
                    hint = {
                        "dated": dated,
                        "first": lo.date().isoformat(),
                        "last": hi.date().isoformat(),
                        "proposal": _proposal(lo, hi),
                    }
                groups.append(
                    {"folder_id": fid, "rel_path": rel, "name": name, "count": n, "cover": covers[fid], "hint": hint}
                )
            total = sum(g["count"] for g in groups)
        return {"total": total, "groups": groups}

    @r.get("/places")
    def used_places(q: str = "", limit: int = Query(10, ge=1, le=50)):
        """Lieux déjà utilisés dans la bibliothèque, les plus fréquents d'abord (suggestions de saisie)."""
        key = search.normalize(q) if q.strip() else ""
        n = func.count()
        with db.session() as s:
            rows = s.execute(
                select(Photo.place, n)
                .where(Photo.place.is_not(None))
                .group_by(Photo.place)
                .order_by(n.desc(), Photo.place)
            ).all()
        out = [{"place": pl, "count": c} for pl, c in rows if not key or key in search.normalize(pl)]
        return out[:limit]

    @r.post("/edit")
    def edit_many(req: BatchEdit, request: Request):
        """Date et lieu de plusieurs photos (`uids`) ou d'un dossier entier (`folder`), écrits dans les fichiers (XMP ou
        EXIF), relus, puis repris par l'index. Peut conserver les dates et les lieux déjà renseignés. `op_ids` :
        opérations inscrites à l'historique (à annuler dans l'ordre inverse)."""
        if scan_job is not None and scan_job.running:
            raise HTTPException(409, "un scan est en cours")
        if (req.uids is None) == (req.folder is None):
            raise HTTPException(422, "donner soit des photos (uids), soit un dossier (folder)")
        given = req.model_fields_set
        if not given & {"date", "place"}:
            raise HTTPException(422, "rien à modifier : donner une date et / ou un lieu")
        with db.session() as s:
            if req.folder is not None:
                if s.get(Folder, req.folder) is None:
                    raise HTTPException(404, "dossier introuvable")
                cond = Photo.folder_id == req.folder if req.direct else _in_folder(s, req.folder)
                found = s.execute(
                    select(Photo.id, Photo.year, Photo.place).where(*([cond] if cond is not None else []))
                ).all()
                where = f"du dossier « {s.get(Folder, req.folder).rel_path or 'racine'} »"
            else:
                found = s.execute(select(Photo.id, Photo.year, Photo.place).where(Photo.uid.in_(req.uids))).all()
                if len(found) != len(set(req.uids)):
                    raise HTTPException(404, "photo introuvable")
                where = ""
        # Un champ à conserver écarte la photo qui l'a déjà ; deux jeux de photos ⇒ deux écritures, deux annulations.
        groups: dict[tuple[bool, bool], list[int]] = {}
        skipped = 0
        for pid, year, place in found:
            do_date = "date" in given and not (req.keep_dates and year is not None)
            do_place = "place" in given and not (req.keep_places and place)
            if do_date or do_place:
                groups.setdefault((do_date, do_place), []).append(pid)
            else:
                skipped += 1
        what = " et ".join(v for k, v in (("date", "la date"), ("place", "le lieu")) if k in given)
        done = writer.WriteResult()
        op_ids: list[int] = []
        try:
            for (do_date, do_place), ids in groups.items():
                change = writer.Change(
                    date=req.date if do_date else writer.UNSET,
                    place=req.place if do_place else writer.UNSET,
                )
                shown = " et ".join(v for ok, v in ((do_date, "la date"), (do_place, "le lieu")) if ok) or what
                label = f"Modification de {shown} sur {len(ids)} photo{'s' if len(ids) > 1 else ''} {where}".strip()
                j = journal_for(request, label)
                res = writer.write(db, library, ids, change, journal=j)
                done.photos += res.photos
                done.updated += res.updated
                done.failed += res.failed
                if getattr(j, "op_id", None):
                    op_ids.append(j.op_id)
        except writer.WriteError as e:
            raise HTTPException(422, str(e)) from None
        except BlockingIOError as e:
            raise HTTPException(409, str(e)) from None
        return {**done.as_dict(), "skipped": skipped, "op_ids": op_ids}

    @r.get("/albums")
    def albums(sort: Literal["name", "count", "recent"] = "name"):
        """Albums avec leur règle, leur nombre de photos, 3 photos de couverture et leur période réelle."""
        with db.session() as s:
            out = [_album_out(s, a) for a in s.scalars(select(Album).options(selectinload(Album.tags)))]
        key = {
            "name": lambda a: a["name"].lower(),
            "count": lambda a: -a["count"],
            "recent": lambda a: a["created_at"] or "",
        }[sort]
        return sorted(out, key=key, reverse=sort == "recent")

    @r.get("/albums/{album_id}")
    def album(album_id: int):
        with db.session() as s:
            a = s.get(Album, album_id)
            if a is None:
                raise HTTPException(404, "album introuvable")
            return _album_out(s, a)

    @r.post("/albums/preview")
    def album_preview(rule: AlbumRule):
        """Ce que donnerait une règle, avant de l'enregistrer : nombre, 8 photos, années et nombre de dossiers."""
        with db.session() as s:
            return _stats(s, _rule(s, rule), 8)

    def save_album(s: Session, a: Album, body: AlbumBody) -> dict:
        name = " ".join(body.name.split())
        clash = s.scalar(select(Album).where(func.lower(Album.name) == name.lower(), Album.id != (a.id or -1)))
        if clash is not None:
            raise HTTPException(409, f"un album s'appelle déjà « {clash.name} »")
        _rule(s, body)
        a.name, a.match = name, body.match
        a.date_from, a.date_to = _period(body)
        a.tags = list(s.scalars(select(Tag).where(Tag.id.in_(set(body.tags)))))
        s.add(a)
        s.flush()
        s.refresh(a)
        return _album_out(s, a)

    @r.post("/albums", status_code=201)
    def create_album(body: AlbumBody):
        """Crée un album (base seulement : aucun fichier n'est modifié)."""
        with db.session() as s:
            return save_album(s, Album(), body)

    @r.put("/albums/{album_id}")
    def update_album(album_id: int, body: AlbumBody):
        with db.session() as s:
            a = s.get(Album, album_id)
            if a is None:
                raise HTTPException(404, "album introuvable")
            return save_album(s, a, body)

    @r.delete("/albums/{album_id}", status_code=204)
    def delete_album(album_id: int):
        """Supprime l'album ; ses tags et les photos ne sont pas touchés."""
        with db.session() as s:
            a = s.get(Album, album_id)
            if a is None:
                raise HTTPException(404, "album introuvable")
            s.delete(a)

    @r.get("/tags")
    def tags(category: TagCategory | None = None):
        """Tags avec leur nombre de photos, par catégorie puis par nom."""
        n = func.count(PhotoTag.photo_id)
        q = select(Tag, n).outerjoin(PhotoTag, PhotoTag.tag_id == Tag.id).group_by(Tag.id)
        if category:
            q = q.where(Tag.category == category)
        with db.session() as s:
            rows = s.execute(q.order_by(Tag.category, Tag.name)).all()
        return [{"id": t.id, "name": t.name, "category": t.category.value, "count": c} for t, c in rows]

    @r.get("/search")
    def search_photos(
        q: str = Query(..., min_length=1, max_length=200),
        cursor: str | None = None,
        limit: int = Query(200, ge=1, le=500),
    ):
        """Recherche : années, décennies, mois et mots (tags, lieu, dossiers, description), sans accents ni majuscules.

        La première page (sans curseur) porte aussi des suggestions : années, dossiers et tags qui correspondent.
        """
        parsed = search.parse(q)
        stmt = select(Photo)
        if parsed.year:
            stmt = stmt.where(Photo.year == parsed.year)
        if parsed.decade:
            stmt = stmt.where(Photo.year >= parsed.decade, Photo.year < parsed.decade + 10)
        if parsed.month:
            stmt = stmt.where(Photo.month == parsed.month)
        for w in parsed.words:
            stmt = stmt.where(Photo.search_text.like(f"%{_escape(w)}%", escape="\\"))
        with db.session() as s:
            page = _page(s, stmt, cursor, limit)
            if cursor is None:
                page["suggestions"] = _suggestions(s, stmt, parsed)
        return {"query": parsed.as_dict(), **page}

    @r.get("/photos/{uid}")
    def photo_detail(uid: str):
        """Tout ce qu'on sait d'une photo : métadonnées, date (précision, source), dossier, tags, albums, fichiers."""
        with db.session() as s:
            p = get_photo(s, uid)
            albums = [
                {"id": a.id, "name": a.name}
                for a in s.scalars(select(Album).options(selectinload(Album.tags)).order_by(Album.name))
                if s.scalar(queries.album_photos(a).where(Photo.id == p.id).limit(1)) is not None
            ]
            return {
                "uid": p.uid,
                "rel_path": p.rel_path,
                "file_name": p.rel_path.rsplit("/", 1)[-1],
                "folder": {"id": p.folder.id, "rel_path": p.folder.rel_path, "name": p.folder.name},
                "raw_path": p.raw_path,
                "size": p.size,
                "width": p.width,
                "height": p.height,
                "taken_at": p.taken_at.isoformat() if p.taken_at else None,
                "precision": p.date_precision.value if p.date_precision else None,
                "date_source": p.date_source.value,
                "description": p.description,
                "place": p.place,
                "lat": p.lat,
                "lon": p.lon,
                "tags": [{"id": t.id, "name": t.name, "category": t.category.value} for t in p.tags],
                "favorite": p.favorite is not None,
                "albums": albums,
                "indexed_at": p.indexed_at.isoformat() if p.indexed_at else None,
            }

    @r.patch("/photos/{uid}")
    def edit_photo(uid: str, req: PhotoEdit, request: Request):
        """Modifie la date, le lieu ou la description d'une photo : écrit dans le fichier (XMP), relu, puis indexé."""
        if scan_job is not None and scan_job.running:
            raise HTTPException(409, "un scan est en cours")
        given = req.model_fields_set
        change = writer.Change(
            date=req.date if "date" in given else writer.UNSET,
            place=req.place if "place" in given else writer.UNSET,
            description=req.description if "description" in given else writer.UNSET,
        )
        with db.session() as s:
            photo = get_photo(s, uid)
            pid, name = photo.id, photo.rel_path.rsplit("/", 1)[-1]
        fields = {"date": "la date", "place": "le lieu", "description": "la description"}
        what = ", ".join(v for k, v in fields.items() if k in given)
        try:
            result = writer.write(
                db, library, [pid], change, journal=journal_for(request, f"Modification de {what} : {name}")
            )
        except writer.WriteError as e:
            raise HTTPException(422, str(e)) from None
        except BlockingIOError as e:
            raise HTTPException(409, str(e)) from None
        if result.failed:
            raise HTTPException(500, result.failed[0]["error"])
        return photo_detail(uid)

    @r.put("/photos/{uid}/favorite", status_code=204)
    def add_favorite(uid: str):
        """Favori : gardé dans la base seulement (sauvegardé par l'export JSON, voir db.backup)."""
        with db.session() as s:
            p = get_photo(s, uid)
            if s.get(Favorite, p.id) is None:
                s.add(Favorite(photo_id=p.id))

    @r.delete("/photos/{uid}/favorite", status_code=204)
    def remove_favorite(uid: str):
        with db.session() as s:
            p = get_photo(s, uid)
            fav = s.get(Favorite, p.id)
            if fav is not None:
                s.delete(fav)

    @r.get("/photos/{uid}/thumb/{size}")
    def thumb(uid: str, size: int, request: Request):
        if size not in thumbs.SIZES or not uid.isalnum() or len(uid) != 16:
            raise HTTPException(404, "miniature inconnue")
        path = thumbs.thumb_path(thumbs_root, uid, size)
        if not path.is_file():
            raise HTTPException(404, "miniature absente (scan en cours ?)")
        return _file(path, request, "image/webp")

    @r.get("/photos/{uid}/image")
    def image(uid: str, request: Request):
        """Image complète affichable : le fichier lui-même s'il est lisible par un navigateur, sinon un JPEG développé
        une fois puis gardé (RAW, TIFF)."""
        with db.session() as s:
            src = source_of(get_photo(s, uid))
        if src.suffix.lower() in BROWSER_EXTS:
            return _file(src, request)
        out = previews / uid[:2] / f"{uid}.jpg"
        with preview_lock:
            if not out.is_file() or out.stat().st_mtime_ns < src.stat().st_mtime_ns:
                img = load_image(src)
                img.thumbnail((PREVIEW_SIDE, PREVIEW_SIDE), Image.Resampling.LANCZOS)
                out.parent.mkdir(parents=True, exist_ok=True)
                tmp = out.with_suffix(".tmp")
                img.save(tmp, "JPEG", quality=90)
                os.replace(tmp, out)
        return _file(out, request, "image/jpeg")

    @r.get("/photos/{uid}/original")
    def original(uid: str, request: Request, raw: bool = False):
        """Téléchargement du fichier d'origine (`raw=true` : le RAW associé, s'il existe)."""
        with db.session() as s:
            p = get_photo(s, uid)
            if raw:
                if not p.raw_path:
                    raise HTTPException(404, "pas de RAW associé")
                path = (library / p.raw_path).resolve()
                if not path.is_relative_to(library.resolve()) or not path.is_file():
                    raise HTTPException(404, "RAW absent de la bibliothèque")
            else:
                path = source_of(p)
        return _file(path, request, filename=path.name)

    return r


def _escape(word: str) -> str:
    return word.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _suggestions(s: Session, stmt: Select, parsed: search.Query) -> dict:
    """Années des photos trouvées, et dossiers / tags dont le nom contient tous les mots cherchés."""
    ids = stmt.with_only_columns(Photo.id).subquery()
    years = s.execute(
        select(Photo.year, func.count())
        .where(Photo.id.in_(select(ids.c.id)), Photo.year.is_not(None))
        .group_by(Photo.year)
        .order_by(func.count().desc(), Photo.year)
        .limit(SUGGESTIONS)
    ).all()

    def matches(name: str) -> bool:
        n = search.normalize(name)
        return bool(parsed.words) and all(w in n for w in parsed.words)

    folders = [
        {"id": f.id, "rel_path": f.rel_path, "name": f.name}
        for f in s.scalars(select(Folder).where(Folder.rel_path != "").order_by(Folder.rel_path))
        if matches(f.name)
    ][:SUGGESTIONS]
    counts = dict(s.execute(select(PhotoTag.tag_id, func.count()).group_by(PhotoTag.tag_id)).all())
    tags = sorted(
        (
            {"id": t.id, "name": t.name, "category": t.category.value, "count": counts.get(t.id, 0)}
            for t in s.scalars(select(Tag))
            if matches(t.name)
        ),
        key=lambda t: -t["count"],
    )[:SUGGESTIONS]
    return {"years": [{"year": y, "count": n} for y, n in sorted(years)], "folders": folders, "tags": tags}
