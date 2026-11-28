"""Routes de l'atelier d'import (`/api/atelier`).

Les lots et les photos sont désignés par une empreinte (`lot_id`, `photo_id`), jamais par un chemin du client.
"""

from __future__ import annotations

from collections import Counter

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse
from PIL import Image
from pydantic import BaseModel, ConfigDict

from ..images import DETECT_MODES, detect_corners
from .files import InvalidFile, PhotoEntry, PhotoFile, PhotoState, PhotoTag, Source
from .groups import PartialDate, Plan
from .inbox import Inbox, lot_id
from .previews import Previews

NO_CACHE = {"Cache-Control": "no-cache"}  # revalidé à chaque affichage (ETag) : une source remplacée se voit


class PhotoPatch(BaseModel):
    """Champs du JSON d'une photo à modifier ; les champs absents restent tels quels."""

    model_config = ConfigDict(extra="forbid")

    state: PhotoState | None = None
    corners: list[tuple[float, float]] | None = None  # None = image entière
    rotate: int | None = None
    detect_mode: str | None = None
    bw: bool | None = None
    source: Source | None = None  # None = automatique
    tags: list[PhotoTag] | None = None
    description: str | None = None
    date: str | None = None  # `1987-07-xx` ou `1987-07` ; None = celle du groupe
    place: str | None = None  # None = celui du groupe


NULLABLE = {"corners", "source", "description", "date", "place"}


def _photo_out(e: PhotoEntry, plan: Plan) -> dict:
    g = plan.group_of(e.key)
    d = e.data
    return {
        "id": e.id,
        "lot": lot_id(e.lot),
        "name": e.stem,
        "files": [p.name for p in e.images],
        "has_raw": e.raw_file is not None,
        "has_jpeg": e.jpeg is not None,
        "state": d.state.value,
        "corners": d.corners,
        "rotate": d.rotate,
        "detect_mode": d.detect_mode,
        "bw": d.bw,
        "source": d.source.value if d.source else None,
        "tags": [t.model_dump(mode="json") for t in d.tags],
        "description": d.description,
        "date": d.date.label if d.date else None,
        "place": d.place,
        "group": {"id": g.id, "name": g.name, "date": g.date.label, "place": g.place} if g else None,
        "error": e.error,
    }


def _lot_out(name: str, photos: list[PhotoEntry], plan: Plan) -> dict:
    states = Counter(p.data.state for p in photos)
    return {
        "id": lot_id(name),
        "name": name,
        "total": len(photos),
        "checked": states[PhotoState.CHECKED],
        "discarded": states[PhotoState.DISCARDED],
        "todo": states[PhotoState.TODO],
        "grouped": sum(plan.group_of(p.key) is not None for p in photos),
        "next": next((i for i, p in enumerate(photos) if p.data.state == PhotoState.TODO), None),
        "errors": sum(p.error is not None for p in photos),
        "cover": [p.id for p in photos[:4]],
    }


def create_router(inbox: Inbox, previews: Previews) -> APIRouter:
    r = APIRouter(prefix="/api/atelier", tags=["atelier"])
    atelier = inbox.atelier

    def plan() -> tuple[Plan, str | None]:
        """Plan des groupes ; illisible : plan vide et la raison (les écrans le signalent)."""
        try:
            return atelier.read_plan(), None
        except InvalidFile as e:
            return Plan(), e.reason

    def lots() -> list[tuple[str, list[PhotoEntry]]]:
        out = []
        for name in atelier.lots():
            try:
                out.append((name, atelier.photos(name)))
            except (ValueError, FileNotFoundError):  # nom inutilisable, dossier disparu
                continue
        return out

    def find(uid: str) -> PhotoEntry:
        try:
            return atelier.find(uid)
        except (FileNotFoundError, ValueError):
            raise HTTPException(404, "photo introuvable") from None

    # --- boîte d'arrivée ---
    @r.get("/inbox")
    def inbox_lots():
        """Lots de la boîte d'arrivée : photos prêtes, fichiers en attente, non pris en charge, sous-dossiers.

        La lisibilité des images n'est vérifiée qu'à l'ouverture (les fichiers illisibles restent alors en attente).
        """
        return [lot.to_dict() for lot in inbox.lots()]

    @r.post("/inbox/{lot_id}/open")
    def open_lot(lot_id: str):
        """Déplace les fichiers prêts du lot dans l'atelier ; le reste est repris à l'ouverture suivante."""
        try:
            return inbox.open(lot_id).to_dict()
        except FileNotFoundError:
            raise HTTPException(404, "lot introuvable") from None
        except ValueError as e:
            raise HTTPException(409, str(e)) from None

    # --- lots de l'atelier ---
    @r.get("/lots")
    def atelier_lots():
        """Lots de l'atelier et leur avancement ; `next` : rang de la première photo à vérifier."""
        p, error = plan()
        return {"lots": [_lot_out(name, photos, p) for name, photos in lots()], "plan_error": error}

    @r.get("/lots/{lid}")
    def atelier_lot(lid: str):
        """Un lot et ses photos, dans l'ordre des noms."""
        p, error = plan()
        for name, photos in lots():
            if lot_id(name) == lid:
                return {
                    "lot": _lot_out(name, photos, p),
                    "photos": [_photo_out(e, p) for e in photos],
                    "plan_error": error,
                }
        raise HTTPException(404, "lot introuvable")

    # --- photos ---
    @r.get("/photos/{uid}")
    def photo(uid: str):
        return _photo_out(find(uid), plan()[0])

    @r.patch("/photos/{uid}")
    def edit_photo(uid: str, req: PhotoPatch):
        """Modifie le JSON de la photo. Écartée : retirée de son groupe. Date, lieu égaux à ceux du groupe : effacés."""
        e = find(uid)
        if e.error:
            raise HTTPException(409, f"JSON illisible, à corriger à la main : {e.error}")
        update: dict = {}
        for f in req.model_fields_set:
            v = getattr(req, f)
            if v is None and f not in NULLABLE:
                raise HTTPException(422, f"{f} : valeur requise")
            update[f] = v
        try:
            if update.get("date"):
                update["date"] = PartialDate.parse(update["date"])
            p, error = plan()
            if error and ({"date", "place"} & update.keys() or update.get("state") == PhotoState.DISCARDED):
                raise HTTPException(409, f"plan.json illisible, à corriger à la main : {error}")
            group = p.group_of(e.key)
            data = PhotoFile.model_validate({**e.data.model_dump(), **update}).without_group_values(group)
            e = atelier.write_photo(e.key, data)
        except InvalidFile as err:
            raise HTTPException(409, f"JSON illisible, à corriger à la main : {err.reason}") from None
        except ValueError as err:  # ValidationError compris
            raise HTTPException(422, str(err)) from None
        if group and data.state == PhotoState.DISCARDED:
            atelier.update_plan(lambda pl: _remove(pl, e.key))
        return _photo_out(e, plan()[0])

    @r.get("/photos/{uid}/thumb")
    def thumb(uid: str):
        e = find(uid)
        try:
            return FileResponse(previews.thumb(e.id, e.source_file), media_type="image/webp", headers=NO_CACHE)
        except (OSError, RuntimeError) as err:
            raise HTTPException(422, f"image illisible : {err}") from None

    @r.get("/photos/{uid}/image")
    def image(uid: str):
        """Aperçu dans le repère de l'original (sans rotation) ; `X-Galadriel-Source` `preview` : RAW non développé."""
        e = find(uid)
        try:
            path, source = previews.image(e.id, e.source_file)
        except (OSError, RuntimeError) as err:
            raise HTTPException(422, f"image illisible : {err}") from None
        return FileResponse(path, media_type="image/jpeg", headers={**NO_CACHE, "X-Galadriel-Source": source})

    @r.post("/photos/{uid}/detect")
    def detect(uid: str, mode: str | None = None):
        """Bords détectés, coins normalisés dans le repère de l'original ; `null` si rien de convaincant."""
        e = find(uid)
        mode = mode or e.data.detect_mode
        if mode not in DETECT_MODES:
            raise HTTPException(422, f"mode de détection inconnu : {mode}")
        try:
            path, _ = previews.image(e.id, e.source_file)
        except (OSError, RuntimeError) as err:
            raise HTTPException(422, f"image illisible : {err}") from None
        with Image.open(path) as img:
            return {"corners": detect_corners(img.convert("RGB"), mode)}

    @r.get("/tags")
    def tags():
        """Tags déjà utilisés dans l'atelier, avec leur nombre de photos (les plus utilisés d'abord)."""
        n: Counter[tuple[str, str]] = Counter()
        for _, photos in lots():
            for e in photos:
                n.update((t.category.value, t.name) for t in e.data.tags)
        return [{"name": name, "category": cat, "count": c} for (cat, name), c in n.most_common()]

    return r


def _remove(plan: Plan, key: str) -> None:
    for g in plan.groups:
        if key in g.photos:
            g.photos.remove(key)
