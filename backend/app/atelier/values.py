"""Valeurs d'une photo de l'atelier (homelab#485) : d'où viennent sa date, son lieu, ses tags et son EXIF.

Priorité : **saisie sur la photo**, puis valeurs du groupe, puis EXIF gardé. Les valeurs du groupe sont lues en direct ;
une photo qui change de groupe garde celles de l'ancien (`PhotoFile.inherited`), sauf demande contraire.

Quand l'EXIF est gardé, la date et les coordonnées d'un groupe ne remplacent celles de la photo que si une option le
demande (`write_date`, `gps: replace`) ; sinon elles complètent ce qui manque, et la date sert au nom du dossier.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from typing import Literal

from .files import Inherited, PhotoEntry, PhotoFile
from .groups import PRESETS, Exif, Geo, Group, PartialDate, PhotoTag, Plan, RetouchOptions, merge_tags
from .shots import Shots

Origin = Literal["group", "photo", "exif"]  # date saisie sur le groupe, ou de sa première photo (saisie, EXIF)


@dataclass(frozen=True)
class GroupDate:
    date: PartialDate | None = None
    origin: Origin | None = None


@dataclass(frozen=True)
class Values:
    """Ce qui vaut pour une photo ; `write_*` : remplace l'EXIF gardé (sinon, seulement s'il manque)."""

    date: PartialDate | None
    write_date: bool
    place: str | None
    geo: Geo | None
    write_gps: bool
    tags: list[PhotoTag]  # du groupe, puis de la photo


def exif_mode(plan: Plan, entry: PhotoEntry) -> Exif | None:
    return plan.exif_of(entry.lot, entry.data.exif, plan.group_of(entry.key))


def group_dates(
    plan: Plan, groups: Iterable[Group], index: dict[str, PhotoEntry], shots: Shots
) -> dict[str, GroupDate]:
    """Date de chaque groupe, par identifiant : la sienne, sinon celle de sa première photo. L'EXIF d'une photo qui sera
    effacé ne compte pas : celui d'un scan donne le jour de la numérisation."""
    out: dict[str, GroupDate] = {}
    first: dict[str, PhotoEntry] = {}
    for g in groups:
        if g.date:
            out[g.id] = GroupDate(g.date, "group")
            continue
        out[g.id] = GroupDate()
        e = next((index[k] for k in g.photos if k in index), None)
        if e is None:
            continue
        own = e.data.date or (e.data.inherited.date if e.data.inherited else None)
        if own:
            out[g.id] = GroupDate(own, "photo")
        elif plan.exif_of(e.lot, e.data.exif, g) != "erase":
            first[g.id] = e
    taken = shots.get(list(first.values())) if first else {}
    for gid, e in first.items():
        if e.id in taken and (day := taken[e.id].day):
            out[gid] = GroupDate(day, "exif")
    return out


def resolve(data: PhotoFile, group: Group | None, group_date: PartialDate | None = None) -> Values:
    """Valeurs de la photo. `group_date` : date effective du groupe (`group_dates`), sinon sa date saisie."""
    options = (group.options if group else None) or RetouchOptions()
    old = data.inherited
    if data.date:
        when, write_date = data.date, True
    elif old and old.date:
        when, write_date = old.date, old.write_date
    else:
        when, write_date = group_date or (group.date if group else None), options.write_date
    if data.place:
        place, geo, write_gps = data.place, data.geo, True
    elif old and old.place:
        place, geo, write_gps = old.place, old.geo, old.gps == "replace"
    else:
        place, geo, write_gps = (
            group.place if group else None,
            group.geo if group else None,
            options.gps == "replace",
        )
    shared = old.tags if old and old.tags else (group.tags if group else [])
    return Values(when, write_date, place, geo, write_gps, merge_tags(shared, data.tags))


def without_group_values(data: PhotoFile, group: Group | None, exif: Exif | None) -> PhotoFile:
    """Copie sans la date ni le lieu qui répètent ce que la photo aurait sans eux (à appliquer avant écriture). Une
    saisie qui remplace l'EXIF gardé, là où la valeur du groupe ne le ferait pas, n'est pas une répétition."""
    if group is None:
        return data
    base = resolve(data.model_copy(update={"date": None, "place": None, "geo": None}), group)
    erased = exif != "keep"
    update: dict = {}
    if data.date and data.date == base.date and (erased or base.write_date):
        update["date"] = None
    if data.place and data.place == base.place and data.geo == base.geo and (erased or base.write_gps or not data.geo):
        update |= {"place": None, "geo": None}
    return data.model_copy(update=update) if update else data


def moved(
    data: PhotoFile, plan: Plan, lot: str, source: Group | None, target: Group | None, *, keep: bool = True
) -> PhotoFile:
    """Photo qui quitte `source` pour `target` (None : mise de côté, ou retour au groupe de départ). Son option EXIF la
    suit toujours ; `keep` : elle garde aussi les valeurs saisies de l'ancien groupe, sinon elle prend celles du
    nouveau."""
    old = data.inherited if keep else None
    if keep and source and (source.date or source.place or source.tags):
        options = source.options or RetouchOptions()
        kept = old or Inherited(group=source.id)
        update: dict = {}
        if source.date and not kept.date:
            update |= {"date": source.date, "write_date": options.write_date}
        if source.place and not kept.place:
            update |= {"place": source.place, "geo": source.geo, "gps": options.gps}
        if source.tags and not kept.tags:
            update["tags"] = list(source.tags)
        old = kept.model_copy(update=update)
    if old and target and old.group == target.id:
        old = None

    if target and target.options:
        mode = plan.exif_of(lot, data.exif, source)
        exif = mode if mode != target.options.exif else None
    else:  # sans options, c'est le préréglage du lot qui s'appliquerait
        mode = data.exif or (source.options.exif if source and source.options else None)
        preset = plan.presets.get(lot)
        exif = None if preset and PRESETS[preset].exif == mode else mode
    return data.model_copy(update={"inherited": old, "exif": exif})
