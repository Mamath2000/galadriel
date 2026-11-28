"""Requêtes de base de l'index, portables SQLite / PostgreSQL (aucune fonction de date propre à un moteur)."""

from __future__ import annotations

from datetime import datetime, time

from sqlalchemy import Select, and_, func, select
from sqlalchemy.orm import Session

from .models import Album, AlbumMatch, AlbumTag, Photo, PhotoTag


def count_by_year(s: Session) -> list[tuple[int | None, int]]:
    """[(année, nombre)] trié ; `None` = photos sans date."""
    q = select(Photo.year, func.count()).group_by(Photo.year).order_by(Photo.year.is_(None), Photo.year)
    return [(y, n) for y, n in s.execute(q)]


def count_by_month(s: Session, year: int) -> list[tuple[int | None, int]]:
    """[(mois, nombre)] d'une année ; `None` = photos datées de l'année seulement."""
    q = (
        select(Photo.month, func.count())
        .where(Photo.year == year)
        .group_by(Photo.month)
        .order_by(Photo.month.is_(None), Photo.month)
    )
    return [(m, n) for m, n in s.execute(q)]


def count_by_decade(s: Session) -> list[tuple[int, int]]:
    """[(décennie, nombre)] : 1960 regroupe 1960..1969 (division entière portable)."""
    decade = (Photo.year - Photo.year % 10).label("decade")
    q = select(decade, func.count()).where(Photo.year.is_not(None)).group_by(decade).order_by(decade)
    return [(d, n) for d, n in s.execute(q)]


def album_photos(album: Album) -> Select[tuple[Photo]]:
    """Photos d'un album : tous les tags demandés (`all`) ou l'un d'eux (`any`), limitées à la période facultative.

    La règle est évaluée à chaque requête : l'album suit tout seul les tags posés sur les photos.
    """
    album_tags = select(AlbumTag.tag_id).where(AlbumTag.album_id == album.id)
    matched = select(PhotoTag.photo_id).where(PhotoTag.tag_id.in_(album_tags))
    if album.match is AlbumMatch.ALL:
        wanted = select(func.count()).select_from(AlbumTag).where(AlbumTag.album_id == album.id).scalar_subquery()
        matched = matched.group_by(PhotoTag.photo_id).having(func.count(PhotoTag.tag_id) == wanted)

    q = select(Photo).where(Photo.id.in_(matched))
    if album.date_from or album.date_to:
        # Une photo datée moins précisément que la période (ex. « 1985 » pour juillet 1985) en reste exclue.
        bounds = []
        if album.date_from:
            bounds.append(Photo.taken_at >= datetime.combine(album.date_from, time.min))
        if album.date_to:
            bounds.append(Photo.taken_at <= datetime.combine(album.date_to, time.max))
        q = q.where(and_(*bounds))
    return q.order_by(Photo.taken_at.is_(None), Photo.taken_at, Photo.id)
