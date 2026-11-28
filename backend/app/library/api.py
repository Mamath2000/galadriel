"""API de consultation de la bibliothèque (Explorer, chronologie) : `/api/library/*`.

Requêtes portables SQLite / PostgreSQL : `GROUP BY` sur `year` / `month`, `ROW_NUMBER() OVER` (SQL standard)
pour les photos de couverture, pagination par curseur sur (`taken_at`, `id`).
"""

from __future__ import annotations

import base64
from datetime import datetime
from pathlib import Path

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import FileResponse, Response
from sqlalchemy import and_, func, or_, select

from ..db import Database
from ..db.models import Album, Favorite, Folder, Photo
from . import thumbs

COVERS_PER_YEAR = 4
COVERS_PER_MONTH = 3
# Les miniatures changent seulement quand le fichier change (rescan) : un jour de cache, revalidé par ETag ensuite.
THUMB_CACHE = "public, max-age=86400"


def _covers(s, key, where, n: int) -> dict:
    """Jusqu'à `n` photos par valeur de `key`, choisies de façon stable (ordre du hash : un échantillon étalé)."""
    rn = func.row_number().over(partition_by=key, order_by=Photo.uid).label("rn")
    sub = select(key.label("k"), Photo.uid, rn).where(where).subquery()
    out: dict = {}
    for row in s.execute(select(sub.c.k, sub.c.uid).where(sub.c.rn <= n).order_by(sub.c.k, sub.c.rn)):
        out.setdefault(row.k, []).append(row.uid)
    return out


def _cursor_encode(taken_at: datetime | None, pid: int) -> str:
    raw = f"{taken_at.isoformat() if taken_at else ''}|{pid}"
    return base64.urlsafe_b64encode(raw.encode()).decode().rstrip("=")


def _cursor_decode(cursor: str) -> tuple[datetime | None, int]:
    try:
        raw = base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)).decode()
        when, pid = raw.rsplit("|", 1)
        return (datetime.fromisoformat(when) if when else None), int(pid)
    except ValueError:
        raise HTTPException(422, "curseur invalide") from None


def _photo_item(p: Photo) -> dict:
    return {
        "uid": p.uid,
        "taken_at": p.taken_at.isoformat() if p.taken_at else None,
        "precision": p.date_precision.value if p.date_precision else None,
        "width": p.width,
        "height": p.height,
    }


def create_router(db: Database, thumbs_root: Path) -> APIRouter:
    r = APIRouter(prefix="/api/library", tags=["bibliothèque"])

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
    def year_detail(year: int):
        """Les 12 mois d'une année (nombre et 3 photos de couverture) et les photos datées de l'année seulement."""
        with db.session() as s:
            rows = dict(
                s.execute(
                    select(func.coalesce(Photo.month, 0), func.count())
                    .where(Photo.year == year)
                    .group_by(func.coalesce(Photo.month, 0))
                ).all()
            )
            covers = _covers(s, func.coalesce(Photo.month, 0), Photo.year == year, COVERS_PER_MONTH)
        if not rows:
            raise HTTPException(404, "aucune photo cette année")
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
        undated: bool = False,
        cursor: str | None = None,
        limit: int = Query(200, ge=1, le=500),
    ):
        """Photos dans l'ordre chronologique, par pages (curseur opaque `next`)."""
        q = select(Photo)
        if undated:
            q = q.where(Photo.year.is_(None))
        if year is not None:
            q = q.where(Photo.year == year)
        if month is not None:
            q = q.where(Photo.month.is_(None) if month == 0 else Photo.month == month)
        with db.session() as s:
            if folder is not None:
                f = s.get(Folder, folder)
                if f is None:
                    raise HTTPException(404, "dossier introuvable")
                sub = select(Folder.id).where(or_(Folder.id == f.id, Folder.rel_path.like(f"{f.rel_path}/%")))
                q = q.where(Photo.folder_id.in_(sub)) if f.rel_path else q
            # Ordre : datées d'abord (taken_at, id), puis sans date (id). Le curseur reprend après le dernier élément.
            if cursor:
                when, pid = _cursor_decode(cursor)
                if when is None:
                    q = q.where(Photo.taken_at.is_(None), Photo.id > pid)
                else:
                    q = q.where(
                        or_(
                            Photo.taken_at > when,
                            and_(Photo.taken_at == when, Photo.id > pid),
                            Photo.taken_at.is_(None),
                        )
                    )
            q = q.order_by(Photo.taken_at.is_(None), Photo.taken_at, Photo.id).limit(limit + 1)
            items = list(s.scalars(q))
            page = [_photo_item(p) for p in items[:limit]]
            nxt = _cursor_encode(items[limit - 1].taken_at, items[limit - 1].id) if len(items) > limit else None
        return {"items": page, "next": nxt}

    @r.get("/photos/{uid}/thumb/{size}")
    def thumb(uid: str, size: int, request: Request):
        if size not in thumbs.SIZES or not uid.isalnum() or len(uid) != 16:
            raise HTTPException(404, "miniature inconnue")
        path = thumbs.thumb_path(thumbs_root, uid, size)
        try:
            st = path.stat()
        except FileNotFoundError:
            raise HTTPException(404, "miniature absente (scan en cours ?)") from None
        etag = f'"{st.st_mtime_ns:x}-{st.st_size:x}"'
        headers = {"Cache-Control": THUMB_CACHE, "ETag": etag}
        if etag in request.headers.get("if-none-match", ""):
            return Response(status_code=304, headers=headers)
        return FileResponse(path, media_type="image/webp", headers=headers)

    return r
