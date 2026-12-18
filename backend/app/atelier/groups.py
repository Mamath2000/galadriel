"""Groupes de l'atelier : date partielle, chemin dans la bibliothèque, plan.

Un groupe devient un dossier de la bibliothèque : `<YYYY>/<YYYY-MM-DD - Label>`, `xx` pour un mois ou un jour
inconnu (`1987/1987-07-xx - Vacances`). L'année est toujours connue. Les fichiers exportés prennent le nom du groupe
suivi de leur rang : `1987-07-xx - Vacances - 001.jpg`.
"""

from __future__ import annotations

import re
import secrets
from datetime import date
from pathlib import Path

from pydantic import BaseModel, ConfigDict, Field, PrivateAttr, field_validator, model_validator

from ..db.models import DatePrecision, TagCategory
from ..service import safe_group

PLAN_VERSION = 1
LOT_KINDS = ("scans", "phone")  # nature d'un lot : numérisations (EXIF effacé) ou photos du téléphone (EXIF gardé)
_NAME_DATE = re.compile(r"^(\d{4})-(\d{2}|xx)-(\d{2}|xx)$")
_ISO_DATE = re.compile(r"^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?$")
_KEY_PART_BAD = re.compile(r"[\\/\x00-\x1f]")


class PartialDate(BaseModel):
    """Date connue à l'année, au mois ou au jour (pas de jour sans mois)."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    year: int = Field(ge=1800, le=2100)
    month: int | None = Field(None, ge=1, le=12)
    day: int | None = Field(None, ge=1, le=31)

    @model_validator(mode="after")
    def _check(self) -> PartialDate:
        if self.day is not None:
            if self.month is None:
                raise ValueError("jour sans mois")
            date(self.year, self.month, self.day)  # ValueError si le jour n'existe pas (30 février)
        return self

    @property
    def precision(self) -> DatePrecision:
        if self.month is None:
            return DatePrecision.YEAR
        return DatePrecision.MONTH if self.day is None else DatePrecision.DAY

    @property
    def label(self) -> str:
        """Forme du nom de groupe : `1987-07-xx`."""
        mm = f"{self.month:02d}" if self.month else "xx"
        dd = f"{self.day:02d}" if self.day else "xx"
        return f"{self.year:04d}-{mm}-{dd}"

    @property
    def iso(self) -> str:
        """Forme courte, celle de `Metadata.date_taken` : `1987`, `1987-07`, `1987-07-14`."""
        return self.label.split("-xx")[0]

    @classmethod
    def parse(cls, value: str) -> PartialDate:
        """Lit `1987-07-xx` (forme du nom de groupe) ou `1987-07` (forme courte) ; la précision vient des `xx`."""
        value = value.strip()
        m = _NAME_DATE.match(value) or _ISO_DATE.match(value)
        if not m:
            raise ValueError(f"date invalide : {value!r}")
        y, mo, d = (None if p in (None, "xx") else int(p) for p in m.groups())
        return cls(year=y, month=mo, day=d)


def check_photo_key(key: str) -> str:
    """Valide une clé de photo `<lot>/<nom de base>` : deux segments, ni `..`, ni fichier caché."""
    parts = key.split("/")
    if len(parts) != 2:
        raise ValueError(f"clé de photo invalide : {key!r}")
    for p in parts:
        if not p or p != p.strip() or p.startswith(".") or _KEY_PART_BAD.search(p) or len(p) > 200:
            raise ValueError(f"clé de photo invalide : {key!r}")
    return key


class PhotoTag(BaseModel):
    """Tag d'une photo ou d'un groupe : catégorie et nom."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    category: TagCategory = TagCategory.THEME
    name: str = Field(min_length=1, max_length=255)


class Geo(BaseModel):
    """Coordonnées d'un lieu (degrés décimaux), choisies dans GeoNames ou reprises d'un lieu déjà utilisé."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    id: int | None = None  # geonameid
    label: str | None = Field(None, max_length=300)  # « Neuville-de-Poitou — Vienne, Nouvelle-Aquitaine »


def merge_tags(*lists: list[PhotoTag]) -> list[PhotoTag]:
    """Tags mis bout à bout, sans doublon de nom (sans tenir compte de la casse) : le premier l'emporte."""
    seen: set[str] = set()
    out: list[PhotoTag] = []
    for tags in lists:
        for t in tags:
            if t.name.casefold() not in seen:
                seen.add(t.name.casefold())
                out.append(t)
    return out


def _new_id() -> str:
    return secrets.token_hex(6)


class Group(BaseModel):
    """Un groupe du plan : futur dossier de la bibliothèque, photos dans l'ordre d'export."""

    model_config = ConfigDict(extra="forbid")

    id: str = Field(default_factory=_new_id, pattern=r"^[0-9a-z]{6,32}$")
    date: PartialDate
    label: str = Field(min_length=1, max_length=80)
    place: str | None = Field(None, max_length=200)
    geo: Geo | None = None  # coordonnées du lieu (GPS à l'export) ; jamais sans lieu
    tags: list[PhotoTag] = []  # appliqués à toutes les photos du groupe à l'export
    photos: list[str] = []

    @field_validator("tags")
    @classmethod
    def _dedupe_tags(cls, v: list[PhotoTag]) -> list[PhotoTag]:
        return merge_tags(v)

    @field_validator("label")
    @classmethod
    def _check_label(cls, v: str) -> str:
        v = " ".join(v.split())
        if not v or "/" in v or "\\" in v or v.endswith("."):
            raise ValueError(f"label invalide : {v!r}")
        return v

    @field_validator("place")
    @classmethod
    def _check_place(cls, v: str | None) -> str | None:
        v = " ".join(v.split()) if v else None
        return v or None

    @field_validator("photos")
    @classmethod
    def _check_photos(cls, v: list[str]) -> list[str]:
        for key in v:
            check_photo_key(key)
        if len(set(v)) != len(v):
            raise ValueError("photo en double dans le groupe")
        return v

    @model_validator(mode="after")
    def _check_geo(self) -> Group:
        if self.geo and not self.place:
            raise ValueError("coordonnées sans lieu")
        return self

    @model_validator(mode="after")
    def _check_path(self) -> Group:
        safe_group(f"{self.date.year:04d}/{self.name}")  # caractères interdits, longueur
        return self

    @property
    def name(self) -> str:
        """Nom du dossier : `1987-07-xx - Vacances`."""
        return f"{self.date.label} - {self.label}"

    @property
    def path(self) -> Path:
        """Chemin relatif dans la bibliothèque : `1987/1987-07-xx - Vacances`."""
        return safe_group(f"{self.date.year:04d}/{self.name}")

    def file_name(self, rank: int, ext: str = ".jpg", last: int | None = None) -> str:
        """Nom du fichier exporté de rang `rank` (1, 2…) : `1987-07-xx - Vacances - 001.jpg`.

        `last` : plus grand numéro de la série (par défaut le nombre de photos), qui fixe le nombre de chiffres.
        """
        width = max(3, len(str(last if last is not None else len(self.photos))))
        return f"{self.name} - {rank:0{width}d}{ext}"


class Plan(BaseModel):
    """`plan.json` : les groupes, communs à tous les lots (une photo appartient à un groupe au plus), et l'ordre des
    photos de chaque lot choisi à l'étape Trier (`lots` : lot → noms de base ; les photos absentes de la liste
    viennent après, par nom)."""

    model_config = ConfigDict(extra="forbid")

    version: int = PLAN_VERSION
    groups: list[Group] = []
    lots: dict[str, list[str]] = {}
    kinds: dict[str, str] = {}  # profil choisi par lot (`scans` tant qu'il ne l'est pas)
    # Plan figé (`freeze`, homelab#479) : groupe de chaque photo et rang dans son lot, calculés une fois.
    _owners: dict[str, Group] | None = PrivateAttr(None)
    _ranks: dict[str, dict[str, int]] = PrivateAttr(default_factory=dict)

    def freeze(self) -> Plan:
        """Plan en lecture seule (celui que garde l'index de l'atelier) : `group_of` et `ordered` en temps constant.
        Un plan figé ne doit plus être modifié sur place."""
        owners: dict[str, Group] = {}
        for g in self.groups:
            for key in g.photos:
                owners.setdefault(key, g)
        self._owners = owners
        return self

    def __eq__(self, other: object) -> bool:  # le contenu seul : un plan figé égale sa copie non figée
        if not isinstance(other, Plan):
            return NotImplemented
        return self.model_dump() == other.model_dump()

    __hash__ = None  # type: ignore[assignment]

    @field_validator("version")
    @classmethod
    def _check_version(cls, v: int) -> int:
        if v != PLAN_VERSION:
            raise ValueError(f"version de plan non prise en charge : {v}")
        return v

    @field_validator("lots")
    @classmethod
    def _check_lots(cls, v: dict[str, list[str]]) -> dict[str, list[str]]:
        for lot, stems in v.items():
            for stem in stems:
                check_photo_key(f"{lot}/{stem}")
            if len(set(stems)) != len(stems):
                raise ValueError(f"photo en double dans l'ordre du lot {lot}")
        return v

    @field_validator("kinds")
    @classmethod
    def _check_kinds(cls, v: dict[str, str]) -> dict[str, str]:
        for lot, kind in v.items():
            check_photo_key(f"{lot}/x")
            if kind not in LOT_KINDS:
                raise ValueError(f"nature de lot inconnue : {kind}")
        return v

    def kind_of(self, lot: str) -> str:
        return self.kinds.get(lot, "scans")

    @model_validator(mode="after")
    def _check(self) -> Plan:
        ids: set[str] = set()
        paths: set[str] = set()
        owner: dict[str, str] = {}
        for g in self.groups:
            if g.id in ids:
                raise ValueError(f"identifiant de groupe en double : {g.id}")
            ids.add(g.id)
            # Insensible à la casse : la bibliothèque peut être servie par un système de fichiers qui l'ignore.
            p = g.path.as_posix().casefold()
            if p in paths:
                raise ValueError(f"deux groupes pour le même dossier : {g.path.as_posix()}")
            paths.add(p)
            for key in g.photos:
                if key in owner:
                    raise ValueError(f"photo dans deux groupes : {key}")
                owner[key] = g.id
        return self

    def group(self, group_id: str) -> Group | None:
        return next((g for g in self.groups if g.id == group_id), None)

    def ordered(self, lot: str, stems: list[str]) -> list[str]:
        """Noms de base d'un lot dans l'ordre choisi ; ceux qui n'y sont pas à la fin, par nom."""
        if self._owners is None:
            pos = {s: i for i, s in enumerate(self.lots.get(lot, []))}
        else:
            pos = self._ranks.get(lot)
            if pos is None:
                pos = self._ranks[lot] = {s: i for i, s in enumerate(self.lots.get(lot, []))}
        return sorted(stems, key=lambda s: (pos.get(s, len(pos)), s))

    def forget(self, key: str) -> None:
        """Retire une photo (`<lot>/<nom de base>`) de son groupe et de l'ordre de son lot."""
        lot, stem = key.split("/", 1)
        for g in self.groups:
            if key in g.photos:
                g.photos.remove(key)
        if stem in self.lots.get(lot, []):
            self.lots[lot].remove(stem)
            if not self.lots[lot]:
                del self.lots[lot]

    def group_of(self, key: str) -> Group | None:
        """Groupe d'une photo (`<lot>/<nom de base>`), ou None."""
        if self._owners is not None:
            return self._owners.get(key)
        return next((g for g in self.groups if key in g.photos), None)
