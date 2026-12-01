"""Schéma de l'index.

La base est un index reconstructible : la bibliothèque (fichiers + XMP) reste la référence. Seuls les albums et
les favoris n'existent qu'ici ; ils s'exportent en JSON (`app.db.backup`).

Portabilité SQLite / PostgreSQL : types génériques, énumérations en VARCHAR + CHECK (`native_enum=False`),
année et mois dénormalisés pour que les comptes soient de simples `GROUP BY` sans fonction de date.
"""

from __future__ import annotations

import enum
from datetime import date, datetime

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    Date,
    DateTime,
    Enum,
    Float,
    ForeignKey,
    Index,
    Integer,
    MetaData,
    String,
    Text,
    UniqueConstraint,
    false,
    func,
    true,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

# Noms de contraintes déterministes : indispensables pour que les migrations Alembic marchent pareil partout.
NAMING = {
    "ix": "ix_%(column_0_label)s",
    "uq": "uq_%(table_name)s_%(column_0_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}


class Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING)


class DatePrecision(enum.StrEnum):
    YEAR = "year"
    MONTH = "month"
    DAY = "day"
    TIME = "time"


class DateSource(enum.StrEnum):
    EXIF = "exif"
    PATH = "path"
    MANUAL = "manual"
    UNKNOWN = "unknown"


class TagCategory(enum.StrEnum):
    THEME = "theme"
    PLACE = "place"
    PERSON = "person"


class AlbumMatch(enum.StrEnum):
    ALL = "all"
    ANY = "any"


def _enum(cls: type[enum.Enum], name: str) -> Enum:
    return Enum(
        cls,
        name=name,
        native_enum=False,
        create_constraint=True,
        length=16,
        values_callable=lambda e: [m.value for m in e],
    )


class Folder(Base):
    __tablename__ = "folder"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    parent_id: Mapped[int | None] = mapped_column(ForeignKey("folder.id", ondelete="CASCADE"), index=True)
    # Chemin relatif à la bibliothèque, séparateur `/` ; "" = racine.
    rel_path: Mapped[str] = mapped_column(String(1024), unique=True)
    name: Mapped[str] = mapped_column(String(255))

    parent: Mapped[Folder | None] = relationship(remote_side=[id], back_populates="children")
    children: Mapped[list[Folder]] = relationship(back_populates="parent", passive_deletes=True)
    photos: Mapped[list[Photo]] = relationship(back_populates="folder", passive_deletes=True)


class Photo(Base):
    __tablename__ = "photo"
    __table_args__ = (
        CheckConstraint("month IS NULL OR (month >= 1 AND month <= 12)", name="month_range"),
        CheckConstraint("month IS NULL OR year IS NOT NULL", name="month_needs_year"),
        CheckConstraint(
            "(year IS NULL AND date_precision IS NULL AND taken_at IS NULL)"
            " OR (year IS NOT NULL AND date_precision IS NOT NULL AND taken_at IS NOT NULL)",
            name="date_consistent",
        ),
        # Comptes par année / mois et filtres de l'Explorer.
        Index("ix_photo_year_month", "year", "month"),
        # Défilement par curseur (chronologie) : (taken_at, id).
        Index("ix_photo_taken_at_id", "taken_at", "id"),
        Index("ix_photo_folder_taken_at", "folder_id", "taken_at"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    # Identifiant exposé par l'API : hash du chemin relatif (jamais un chemin fourni par le client).
    uid: Mapped[str] = mapped_column(String(16), unique=True)
    rel_path: Mapped[str] = mapped_column(String(1024), unique=True)
    folder_id: Mapped[int] = mapped_column(ForeignKey("folder.id", ondelete="CASCADE"))

    # Fichier (rescan incrémental) : taille et date de modification du fichier et de son XMP annexe éventuel.
    size: Mapped[int] = mapped_column(BigInteger)
    mtime_ns: Mapped[int] = mapped_column(BigInteger)
    sidecar_mtime_ns: Mapped[int | None] = mapped_column(BigInteger)
    # RAW du même nom dans le même dossier (photo.dng à côté de photo.jpg) : fichier d'origine, non indexé à part.
    raw_path: Mapped[str | None] = mapped_column(String(1024))
    width: Mapped[int | None] = mapped_column(Integer)
    height: Mapped[int | None] = mapped_column(Integer)

    # Date de prise de vue. `taken_at` = début de la période connue (1985 → 1985-01-01 00:00), heure locale sans
    # fuseau comme dans l'EXIF ; `year` / `month` ne sont renseignés que jusqu'à la précision connue.
    taken_at: Mapped[datetime | None] = mapped_column(DateTime)
    year: Mapped[int | None] = mapped_column(Integer)
    month: Mapped[int | None] = mapped_column(Integer)
    date_precision: Mapped[DatePrecision | None] = mapped_column(_enum(DatePrecision, "date_precision"))
    date_source: Mapped[DateSource] = mapped_column(
        _enum(DateSource, "date_source"), default=DateSource.UNKNOWN, server_default=DateSource.UNKNOWN.value
    )

    description: Mapped[str | None] = mapped_column(Text)
    place: Mapped[str | None] = mapped_column(String(255))
    lat: Mapped[float | None] = mapped_column(Float)
    lon: Mapped[float | None] = mapped_column(Float)

    # Texte de recherche normalisé (minuscules, sans accents) : dossiers, nom, description, lieu, tags (library.search).
    search_text: Mapped[str | None] = mapped_column(Text)

    indexed_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.current_timestamp())

    folder: Mapped[Folder] = relationship(back_populates="photos")
    tags: Mapped[list[Tag]] = relationship(secondary="photo_tag", back_populates="photos")
    favorite: Mapped[Favorite | None] = relationship(back_populates="photo", passive_deletes=True)

    def set_date(self, when: datetime | None, precision: DatePrecision | None, source: DateSource) -> None:
        """Renseigne la date de façon cohérente avec sa précision (tronque ce qui n'est pas connu)."""
        if when is None or precision is None:
            self.taken_at = self.year = self.month = self.date_precision = None
            self.date_source = DateSource.UNKNOWN
            return
        if precision is DatePrecision.YEAR:
            when = datetime(when.year, 1, 1)
        elif precision is DatePrecision.MONTH:
            when = datetime(when.year, when.month, 1)
        elif precision is DatePrecision.DAY:
            when = datetime(when.year, when.month, when.day)
        self.taken_at = when.replace(tzinfo=None, microsecond=0)
        self.year = when.year
        self.month = None if precision is DatePrecision.YEAR else when.month
        self.date_precision = precision
        self.date_source = source


class Tag(Base):
    __tablename__ = "tag"
    __table_args__ = (UniqueConstraint("category", "name", name="uq_tag_category_name"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(255))
    category: Mapped[TagCategory] = mapped_column(
        _enum(TagCategory, "tag_category"), default=TagCategory.THEME, server_default=TagCategory.THEME.value
    )

    photos: Mapped[list[Photo]] = relationship(secondary="photo_tag", back_populates="tags", passive_deletes=True)


class PhotoTag(Base):
    __tablename__ = "photo_tag"
    __table_args__ = (Index("ix_photo_tag_tag_id_photo_id", "tag_id", "photo_id"),)

    photo_id: Mapped[int] = mapped_column(ForeignKey("photo.id", ondelete="CASCADE"), primary_key=True)
    tag_id: Mapped[int] = mapped_column(ForeignKey("tag.id", ondelete="CASCADE"), primary_key=True)


class Album(Base):
    """Un album est une règle sur des tags (tous ou l'un d'eux), avec une période facultative."""

    __tablename__ = "album"
    __table_args__ = (
        CheckConstraint("date_from IS NULL OR date_to IS NULL OR date_from <= date_to", name="period_order"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(255), unique=True)
    match: Mapped[AlbumMatch] = mapped_column(
        _enum(AlbumMatch, "album_match"), default=AlbumMatch.ALL, server_default=AlbumMatch.ALL.value
    )
    date_from: Mapped[date | None] = mapped_column(Date)
    date_to: Mapped[date | None] = mapped_column(Date)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.current_timestamp())

    tags: Mapped[list[Tag]] = relationship(secondary="album_tag")


class AlbumTag(Base):
    __tablename__ = "album_tag"

    album_id: Mapped[int] = mapped_column(ForeignKey("album.id", ondelete="CASCADE"), primary_key=True)
    tag_id: Mapped[int] = mapped_column(ForeignKey("tag.id", ondelete="CASCADE"), primary_key=True, index=True)


class Favorite(Base):
    __tablename__ = "favorite"

    photo_id: Mapped[int] = mapped_column(ForeignKey("photo.id", ondelete="CASCADE"), primary_key=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.current_timestamp())

    photo: Mapped[Photo] = relationship(back_populates="favorite")


class GeoPlace(Base):
    """Lieu GeoNames (`make geonames-import`) : coordonnées proposées pour le lieu saisi dans l'atelier.

    Données de référence, réimportables à tout moment (GeoNames, CC BY 4.0) ; `id` = geonameid.
    """

    __tablename__ = "geoplace"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    name: Mapped[str] = mapped_column(String(200))
    admin2: Mapped[str | None] = mapped_column(String(200))  # département
    admin1: Mapped[str | None] = mapped_column(String(200))  # région
    country: Mapped[str] = mapped_column(String(2))
    country_name: Mapped[str | None] = mapped_column(String(100))
    lat: Mapped[float] = mapped_column(Float)
    lon: Mapped[float] = mapped_column(Float)
    population: Mapped[int] = mapped_column(BigInteger, default=0, server_default="0")
    feature: Mapped[str] = mapped_column(String(10))  # code GeoNames : PPL, PPLA2, PPLX…


class GeoName(Base):
    """Nom normalisé (minuscules, sans accents) d'un lieu GeoNames : recherche par préfixe sur l'index de la clé."""

    __tablename__ = "geoname"

    key: Mapped[str] = mapped_column(String(200), primary_key=True)
    place_id: Mapped[int] = mapped_column(ForeignKey("geoplace.id", ondelete="CASCADE"), primary_key=True, index=True)


class UserProfile(enum.StrEnum):
    ADMIN = "admin"
    VIEWER = "viewer"
    # Compte intégré du premier démarrage et de la récupération : il ne gère que les comptes.
    SUPERADMIN = "superadmin"


class User(Base):
    """Compte. Contrairement au reste de l'index, ces tables ne se reconstruisent pas depuis les fichiers."""

    __tablename__ = "user"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    # Identifiant de connexion, toujours en minuscules.
    username: Mapped[str] = mapped_column(String(64), unique=True)
    name: Mapped[str | None] = mapped_column(String(120))
    profile: Mapped[UserProfile] = mapped_column(_enum(UserProfile, "user_profile"))
    # `scrypt$N$r$p$sel$empreinte` ; vide = compte sans mot de passe (ne peut pas se connecter).
    password_hash: Mapped[str | None] = mapped_column(String(255))
    # Mot de passe à usage unique du superadmin : valable jusqu'à cette date.
    password_expires_at: Mapped[datetime | None] = mapped_column(DateTime)
    # Mot de passe temporaire : à remplacer avant tout autre usage.
    must_change_password: Mapped[bool] = mapped_column(default=False, server_default=false())
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime)

    sessions: Mapped[list[AuthSession]] = relationship(back_populates="user", passive_deletes=True)


class UserScope(Base):
    """Périmètre de visibilité d'un compte `viewer` (homelab#417) : un dossier (sous-dossiers compris) ou un tag.

    Un viewer voit les photos de ses dossiers **et** celles de ses tags ; sans aucune ligne, il ne voit rien.
    Disparaît avec le compte, le dossier ou le tag : le périmètre ne s'élargit jamais tout seul.
    """

    __tablename__ = "user_scope"
    __table_args__ = (
        CheckConstraint("(folder_id IS NULL) <> (tag_id IS NULL)", name="folder_xor_tag"),
        UniqueConstraint("user_id", "folder_id", name="uq_user_scope_user_folder"),
        UniqueConstraint("user_id", "tag_id", name="uq_user_scope_user_tag"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("user.id", ondelete="CASCADE"), index=True)
    folder_id: Mapped[int | None] = mapped_column(ForeignKey("folder.id", ondelete="CASCADE"))
    tag_id: Mapped[int | None] = mapped_column(ForeignKey("tag.id", ondelete="CASCADE"))


class Share(Base):
    """Partage (homelab#426, #427) : des dossiers et / ou des tags ouverts, en lecture seule, à des comptes nommés
    et, en option, à qui connaît un lien secret. Le jeton du lien n'est jamais gardé : seulement son empreinte."""

    __tablename__ = "share"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    description: Mapped[str | None] = mapped_column(Text)
    created_by: Mapped[str | None] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(DateTime)
    # Fin de validité (exclusive, UTC) ; vide = sans expiration.
    expires_at: Mapped[datetime | None] = mapped_column(DateTime)
    active: Mapped[bool] = mapped_column(default=True, server_default=true())
    allow_download: Mapped[bool] = mapped_column(default=False, server_default=false())
    hide_gps: Mapped[bool] = mapped_column(default=False, server_default=false())
    # Lien secret facultatif : empreinte SHA-256 du jeton, mot de passe (scrypt) et fin de validité facultatifs.
    secret_hash: Mapped[str | None] = mapped_column(String(64), index=True)
    secret_password_hash: Mapped[str | None] = mapped_column(String(255))
    secret_expires_at: Mapped[datetime | None] = mapped_column(DateTime)
    last_access_at: Mapped[datetime | None] = mapped_column(DateTime)
    access_count: Mapped[int] = mapped_column(Integer, default=0, server_default="0")

    scope: Mapped[list[ShareScope]] = relationship(cascade="all, delete-orphan", passive_deletes=True)
    people: Mapped[list[ShareUser]] = relationship(cascade="all, delete-orphan", passive_deletes=True)


class ShareScope(Base):
    """Périmètre d'un partage : un dossier (sous-dossiers compris) ou un tag."""

    __tablename__ = "share_scope"
    __table_args__ = (CheckConstraint("(folder_id IS NULL) <> (tag_id IS NULL)", name="folder_xor_tag"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    share_id: Mapped[int] = mapped_column(ForeignKey("share.id", ondelete="CASCADE"), index=True)
    folder_id: Mapped[int | None] = mapped_column(ForeignKey("folder.id", ondelete="CASCADE"))
    tag_id: Mapped[int | None] = mapped_column(ForeignKey("tag.id", ondelete="CASCADE"))


class ShareUser(Base):
    """Compte nommé qui a accès à un partage."""

    __tablename__ = "share_user"

    share_id: Mapped[int] = mapped_column(ForeignKey("share.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("user.id", ondelete="CASCADE"), primary_key=True)


class ShareGrant(Base):
    """Accès ouvert avec un lien secret : l'identifiant est l'empreinte du jeton du cookie."""

    __tablename__ = "share_grant"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    share_id: Mapped[int] = mapped_column(ForeignKey("share.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime)
    expires_at: Mapped[datetime] = mapped_column(DateTime)


class AuditEvent(Base):
    """Événement d'audit : qui a fait quoi et quand. Sans secret (ni mot de passe, ni jeton de partage)."""

    __tablename__ = "audit_event"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    at: Mapped[datetime] = mapped_column(DateTime, index=True)
    username: Mapped[str | None] = mapped_column(String(64))
    kind: Mapped[str] = mapped_column(String(24))  # account, share, access
    summary: Mapped[str] = mapped_column(String(500))
    share_id: Mapped[int | None] = mapped_column(
        Integer, index=True
    )  # pas de clé étrangère : l'audit survit au partage


class AuthSession(Base):
    """Session d'un navigateur. L'identifiant est l'empreinte du jeton du cookie : il ne permet pas de la rejouer."""

    __tablename__ = "auth_session"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("user.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime)
    # Fin effective : la fin absolue ou le délai d'inactivité depuis la dernière utilisation, le premier des deux.
    expires_at: Mapped[datetime] = mapped_column(DateTime, index=True)
    ends_at: Mapped[datetime] = mapped_column(DateTime)
    ip: Mapped[str | None] = mapped_column(String(64))
    user_agent: Mapped[str | None] = mapped_column(String(256))

    user: Mapped[User] = relationship(back_populates="sessions")


class OpStatus(enum.StrEnum):
    RUNNING = "running"  # en cours (ou interrompue : annulée au démarrage suivant)
    DONE = "done"
    FAILED = "failed"  # échouée, revenue à l'état précédent
    UNDONE = "undone"  # annulée par une opération `undo`


class LibraryOp(Base):
    """Opération sur les fichiers de la bibliothèque (homelab#421, #422, #423) : journal, annulation, corbeille.

    Comme les comptes, ce journal n'existe que dans la base : il ne se reconstruit pas depuis les fichiers.
    `data` (JSON) garde ce qu'il faut pour annuler : correspondance des chemins dans l'index, photos supprimées et leurs
    favoris, valeurs des métadonnées avant une modification.
    """

    __tablename__ = "library_op"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    kind: Mapped[str] = mapped_column(String(32))
    status: Mapped[OpStatus] = mapped_column(_enum(OpStatus, "op_status"))
    summary: Mapped[str] = mapped_column(String(500))
    username: Mapped[str | None] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(DateTime, index=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime)
    # Annulation : l'opération `undo` qui a annulé celle-ci, et pour une `undo`, l'opération annulée.
    undone_by: Mapped[int | None] = mapped_column(ForeignKey("library_op.id", ondelete="SET NULL"))
    undo_of: Mapped[int | None] = mapped_column(ForeignKey("library_op.id", ondelete="SET NULL"))
    # Corbeille vidée (délai de conservation dépassé) : l'opération ne peut plus être annulée.
    purged: Mapped[bool] = mapped_column(default=False, server_default=false())
    error: Mapped[str | None] = mapped_column(Text)
    data: Mapped[str] = mapped_column(Text, default="{}")

    items: Mapped[list[LibraryOpItem]] = relationship(
        back_populates="op", order_by="LibraryOpItem.seq", passive_deletes=True
    )


class LibraryOpItem(Base):
    """Un pas d'une opération, dans l'ordre d'exécution. Chemins relatifs à la bibliothèque, séparateur `/`.

    `file` / `dir` : déplacement ou renommage de `src` vers `dst` ; `mkdir` / `rmdir` : création / retrait de `dst` ;
    `meta` : métadonnées écrites dans le fichier `dst`. `size` / `mtime_ns` : état du fichier après l'opération, vérifié
    avant une annulation (un fichier modifié depuis n'est pas touché).
    """

    __tablename__ = "library_op_item"
    __table_args__ = (Index("ix_library_op_item_src", "src"), Index("ix_library_op_item_dst", "dst"))

    op_id: Mapped[int] = mapped_column(ForeignKey("library_op.id", ondelete="CASCADE"), primary_key=True)
    seq: Mapped[int] = mapped_column(Integer, primary_key=True)
    kind: Mapped[str] = mapped_column(String(8))
    src: Mapped[str | None] = mapped_column(String(1024))
    dst: Mapped[str] = mapped_column(String(1024))
    size: Mapped[int | None] = mapped_column(BigInteger)
    mtime_ns: Mapped[int | None] = mapped_column(BigInteger)
    done: Mapped[bool] = mapped_column(default=False, server_default=false())

    op: Mapped[LibraryOp] = relationship(back_populates="items")
