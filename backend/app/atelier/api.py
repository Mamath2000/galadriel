"""Routes de l'atelier d'import (`/api/atelier`).

Les lots et les photos sont désignés par une empreinte (`lot_id`, `photo_id`), jamais par un chemin du client.
"""

from __future__ import annotations

import io
from bisect import bisect_right
from collections import Counter
from collections.abc import Callable
from datetime import datetime
from pathlib import Path
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query, Response
from fastapi.responses import FileResponse, JSONResponse
from PIL import Image, ImageOps
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select

from .. import geo
from ..db import Database
from ..db.models import Photo
from ..errors import first_error
from ..geo.recent import RecentPlaces
from ..images import DETECT_MODES, RAW_EXTS, detect_corners, rotate_image, warp_quad
from ..metadata import exiftool_available
from .execute import Busy, PlanRun, Prepared, next_rank
from .files import CropRatio, InvalidFile, PhotoEntry, PhotoFile, PhotoState, PhotoTag, Source, normalize_raw
from .groups import Geo, Group, PartialDate, Plan
from .inbox import Inbox, lot_id, raw_pairs
from .jobs import Job, Jobs
from .previews import Previews, sneak_peek
from .shots import Shot, source_of

NO_CACHE = {"Cache-Control": "no-cache"}  # revalidé à chaque affichage (ETag) : une source remplacée se voit
# URL versionnée (`?v=`, `PhotoEntry.version`) : le navigateur garde la vignette sans redemander (homelab#479).
IMMUTABLE = {"Cache-Control": "private, max-age=31536000, immutable"}


def _json(body: object) -> JSONResponse:
    """Réponse des listes de photos : le corps est déjà prêt pour JSON, sans le parcours récursif de FastAPI
    (`jsonable_encoder`, l'essentiel du temps d'une liste de quelques milliers de photos, homelab#479)."""
    return JSONResponse(body)


class PhotoPatch(BaseModel):
    """Champs du JSON d'une photo à modifier ; les champs absents restent tels quels."""

    model_config = ConfigDict(extra="forbid")

    state: PhotoState | None = None
    corners: list[tuple[float, float]] | None = None  # None = image entière
    crop_ratio: CropRatio | None = None
    rotate: int | None = None
    flip: bool | None = None
    detect_mode: str | None = None
    bw: bool | None = None
    source: Source | None = None  # None = automatique
    raw: dict[str, float | int | bool | str] | None = None  # développement RAW : `wb`, `exposure` (EV)
    tags: list[PhotoTag] | None = None
    description: str | None = None
    date: str | None = None  # `1987-07-xx` ou `1987-07` ; None = celle du groupe
    place: str | None = None  # None = celui du groupe
    geo: Geo | None = None  # coordonnées du lieu ; un lieu envoyé sans elles n'en a pas


class KindBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["scans", "phone"]


NULLABLE = {"corners", "crop_ratio", "source", "description", "date", "place", "geo"}


class GroupBody(BaseModel):
    """Création ou modification d'un groupe ; en modification, les champs absents restent tels quels."""

    model_config = ConfigDict(extra="forbid")

    date: str | None = None  # `1987-07-xx`, `1987-07` ou `1987`
    label: str | None = None
    place: str | None = None
    geo: Geo | None = None  # coordonnées du lieu ; un lieu modifié sans elles n'en a plus
    tags: list[PhotoTag] | None = None  # appliqués à toutes les photos du groupe


class PhotoIds(BaseModel):
    ids: list[str] = Field(min_length=1, max_length=5000)


class RunBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    groups: list[str] | None = Field(None, max_length=1000)  # None = tous les groupes prêts


def _geo(g: Geo | None) -> dict | None:
    return g.model_dump(mode="json") if g else None


def _tags(tags: list[PhotoTag]) -> list[dict]:
    return [t.model_dump(mode="json") for t in tags]


def _exif_out(shot: Shot | None) -> dict | None:
    if shot is None:
        return None
    return {
        "lat": shot.lat,
        "lon": shot.lon,
        "camera": shot.camera,
        "width": shot.width,
        "height": shot.height,
    }


def _photo_out(e: PhotoEntry, plan: Plan, rank: int, shot: Shot | None = None) -> dict:
    g = plan.group_of(e.key)
    d = e.data
    return {
        "kind": plan.kind_of(e.lot),  # nature du lot : `scans` ou `phone`
        "taken": shot.taken.isoformat(timespec="minutes") if shot and shot.taken else None,  # EXIF, lots téléphone
        "gps": shot.has_gps if shot else None,  # la photo porte ses coordonnées (elles priment sur le lieu du groupe)
        "exif": _exif_out(shot),  # EXIF affiché en lecture seule (lots téléphone, homelab#477)
        "id": e.id,
        "lot": lot_id(e.lot),
        "lot_name": e.lot,
        "rank": rank,  # place dans le lot : `?n=` de l'écran Retoucher
        "v": e.version,  # version de la vignette (`thumb?v=`)
        "name": e.stem,
        "files": [p.name for p in e.images],
        "has_raw": e.raw_file is not None,
        "has_jpeg": e.jpeg is not None,
        "state": d.state.value,
        "corners": d.corners,
        "crop_ratio": d.crop_ratio,
        "rotate": d.rotate,
        "flip": d.flip,
        "detect_mode": d.detect_mode,
        "bw": d.bw,
        "source": d.source.value if d.source else None,
        "raw": d.raw,
        "tags": _tags(d.tags),
        "description": d.description,
        "date": d.date.label if d.date else None,
        "place": d.place,
        "geo": _geo(d.geo),
        "group": {
            "id": g.id,
            "name": g.name,
            "date": g.date.label,
            "place": g.place,
            "geo": _geo(g.geo),
            "tags": _tags(g.tags),
        }
        if g
        else None,
        "error": e.error,
    }


def _lot_out(name: str, photos: list[PhotoEntry], plan: Plan) -> dict:
    states = Counter(p.data.state for p in photos)
    return {
        "id": lot_id(name),
        "name": name,
        "kind": plan.kind_of(name),
        "kind_chosen": name in plan.kinds,  # sinon le profil est demandé à l'ouverture du lot (homelab#481)
        "total": len(photos),
        "checked": states[PhotoState.CHECKED],
        "discarded": states[PhotoState.DISCARDED],
        "todo": states[PhotoState.TODO],
        "grouped": sum(plan.group_of(p.key) is not None for p in photos),
        "ungrouped": sum(p.data.state == PhotoState.CHECKED and plan.group_of(p.key) is None for p in photos),
        "next": next((i for i, p in enumerate(photos) if p.data.state == PhotoState.TODO), None),
        "errors": sum(p.error is not None for p in photos),
        "cover": [{"id": p.id, "v": p.version} for p in photos[:4]],
    }


def _group_out(g: Group, entries: dict[str, PhotoEntry], library: Path) -> dict:
    present = [entries[k] for k in g.photos if k in entries]
    return {
        "id": g.id,
        "name": g.name,
        "path": g.path.as_posix(),
        "date": g.date.label,
        "label": g.label,
        "place": g.place,
        "geo": _geo(g.geo),
        "tags": _tags(g.tags),
        "photos": [e.id for e in present],  # dans l'ordre d'export
        "missing": [k for k in g.photos if k not in entries],  # clés sans image (fichier retiré à la main)
        "unchecked": sum(e.data.state != PhotoState.CHECKED for e in present),
        "lots": len({e.lot for e in present}),
        "exists": (library / g.path).is_dir(),  # dossier déjà dans la bibliothèque
        "first": next_rank(library / g.path, g.name),  # premier numéro de fichier à l'export
    }


def _prepared_out(p: Prepared) -> dict:
    g = p.group
    return {
        "id": g.id,
        "name": g.name,
        "path": g.path.as_posix(),
        "date": g.date.label,
        "place": g.place,
        "geo": _geo(g.geo),
        "tags": _tags(g.tags),
        "exists": p.exists,
        "first": p.first,
        "files": [
            {
                "id": it.entry.id,
                "v": it.entry.version,
                "name": it.entry.stem,
                "lot_name": it.entry.lot,
                "file": p.file_name(i),
                "date": it.date.label,
                "place": it.place,
                "geo": _geo(it.geo),
                "own_date": it.entry.data.date is not None,
                "own_place": it.entry.data.place is not None,
                "tags": _tags(it.tags),
                "description": it.entry.data.description,
                "source": "raw" if it.entry.source_file.suffix.lower() in RAW_EXTS else "jpeg",
                "cropped": it.entry.data.corners is not None,
                "rotate": it.entry.data.rotate,
                "flip": it.entry.data.flip,
                "bw": it.entry.data.bw,
                "phone": it.phone,  # lot « téléphone » : EXIF d'origine gardé
                "copied": it.copies,  # exporté sans ré-encodage
            }
            for i, it in enumerate(p.items)
        ],
        "skipped": p.skipped,
    }


def create_router(
    inbox: Inbox,
    previews: Previews,
    library: Path,
    runner: PlanRun,
    recent: RecentPlaces | None = None,
    *,
    geonames: Database | None = None,
) -> APIRouter:
    """`geonames` : la base GeoNames commune ; absente, aucun lieu GeoNames n'est proposé."""
    recent = recent or RecentPlaces(runner.archive.parent / "places.json")
    geodb = geonames
    r = APIRouter(prefix="/api/atelier", tags=["atelier"])
    atelier = inbox.atelier

    def plan() -> tuple[Plan, str | None]:
        """Plan des groupes ; illisible : plan vide et la raison (les écrans le signalent)."""
        try:
            return atelier.read_plan(), None
        except InvalidFile as e:
            return Plan(), e.reason

    def lots(p: Plan | None = None) -> list[tuple[str, list[PhotoEntry]]]:
        """Lots de l'atelier et leurs photos, dans l'ordre choisi à l'étape Trier (sinon des noms)."""
        p = p or plan()[0]
        out = []
        for name in atelier.lots():
            try:
                photos = {e.stem: e for e in atelier.photos(name)}
            except (ValueError, FileNotFoundError):  # nom inutilisable, dossier disparu
                continue
            out.append((name, [photos[s] for s in p.ordered(name, list(photos))]))
        return out

    def find(uid: str) -> PhotoEntry:
        try:
            return atelier.find(uid)
        except (FileNotFoundError, ValueError):
            raise HTTPException(404, "photo introuvable") from None

    def rank_of(e: PhotoEntry, p: Plan) -> int:
        """Rang de la photo dans son lot (ordre choisi, sinon des noms de base), lu dans l'index."""
        stems = p.ordered(e.lot, [x.stem for x in atelier.photos(e.lot)])
        return stems.index(e.stem) if e.stem in stems else 0

    shots = runner.shots

    def shot_map(
        entries: list[PhotoEntry], p: Plan, progress: Callable[[int, int], None] | None = None
    ) -> dict[str, Shot]:
        """Prise de vue (EXIF) des photos des lots de téléphone seulement : lue une fois, gardée en mémoire."""
        return shots.get([e for e in entries if p.kind_of(e.lot) == "phone" and not e.error], progress)

    def sort_by_date(name: str, progress: Callable[[int, int], None] | None = None) -> None:
        """Ordre du lot par date de prise de vue ; les photos sans date à la fin, par nom."""
        photos = atelier.photos(name)
        p = plan()[0]
        taken = shot_map(photos, p, progress)

        def key(e: PhotoEntry) -> tuple[bool, datetime, str]:
            when = taken[e.id].taken if e.id in taken else None
            return (when is None, when or datetime.min, e.stem)

        ordered = sorted(photos, key=key)

        def fn(pl: Plan) -> None:
            pl.lots[name] = [e.stem for e in ordered]

        change(fn)

    def insert_by_date(name: str, new: dict[str, datetime], progress: Callable[[int, int], None] | None = None) -> None:
        """Place les nouvelles photos du lot à leur date, sans retrier les autres (homelab#480) : chacune juste avant
        la première photo du lot datée après elle, sinon à la fin. Date d'une photo : EXIF, sinon date du fichier."""
        photos = {e.stem: e for e in atelier.photos(name)}
        new = {s: d for s, d in new.items() if s in photos}
        if not new:
            return
        old = [e for s, e in photos.items() if s not in new and not e.error]
        taken = shots.get(old, progress)
        dates = {e.stem: (taken[e.id].taken if e.id in taken else None) or _file_date(e) for e in old}

        def fn(pl: Plan) -> None:  # l'ordre lu au moment d'écrire : un ordre réglé entre-temps n'est pas perdu
            base = [s for s in pl.ordered(name, list(photos)) if s not in new]
            ceiling: list[datetime] = []  # date la plus récente jusqu'à chaque rang : croissante, donc `bisect`
            for s in base:
                when = dates.get(s) or datetime.min
                ceiling.append(max(when, ceiling[-1]) if ceiling else when)
            slots: dict[int, list[str]] = {}
            for s, when in sorted(new.items(), key=lambda x: (x[1], x[0])):
                slots.setdefault(bisect_right(ceiling, when), []).append(s)
            order = [*slots.get(0, [])]
            for i, s in enumerate(base, 1):
                order += [s, *slots.get(i, [])]
            pl.lots[name] = order

        change(fn)

    # --- boîte d'arrivée ---
    @r.get("/inbox")
    def inbox_lots():
        """Lots de la boîte d'arrivée : photos prêtes, fichiers en attente, non pris en charge, sous-dossiers.

        La lisibilité des images n'est vérifiée qu'à l'ouverture (les fichiers illisibles restent alors en attente).
        """
        found = inbox.lots()
        pairs = raw_pairs(found)
        return [d | {"photos": d["photos"] - pairs.get(lot.name, 0)} for lot in found for d in [lot.to_dict()]]

    jobs = Jobs()  # ouvertures en cours, propres à cette instance (homelab#475)

    @r.post("/inbox/analyze", status_code=202)
    def analyze_inbox():
        """Lance l'analyse de la boîte d'arrivée en tâche de fond (suivie par `GET /jobs`) : ses fichiers prêts vont
        dans l'atelier, le reste est repris à l'analyse suivante. 409 tout de suite si rien n'est prêt ou si une
        analyse tourne déjà.

        Chaque photo va dans le lot de son mois de prise de vue et de son dossier ; les nouvelles s'insèrent à leur
        date dans l'ordre du lot, sans le retrier (homelab#480). Le profil d'un nouveau lot reste à choisir.
        """
        if not any(lot.ready and not lot.error for lot in inbox.lots()):
            raise HTTPException(409, "rien à analyser : fichiers en cours de réception ou boîte d'arrivée vide")

        def work(job: Job) -> None:
            def seen(path: Path) -> None:
                if src := sneak_peek(path):
                    jobs.peek(job, src)

            opened = inbox.open(progress=lambda phase, done, total: jobs.step(job, phase, done, total), seen=seen)
            job.result = opened.to_dict()
            job.atelier_lots = [lot_id(o.lot) for o in opened.lots]
            job.atelier_lot = job.atelier_lots[-1]  # le mois le plus récent
            for o in opened.lots:
                try:
                    if not o.merged:  # nouveau lot : pas le profil d'un ancien lot de même nom, déjà exporté
                        change(lambda pl, name=o.lot: pl.kinds.pop(name, None))
                    jobs.step(job, "dates")
                    insert_by_date(o.lot, o.new, lambda done, total: jobs.step(job, "dates", done, total))
                except (HTTPException, InvalidFile, ValueError, OSError) as err:
                    msg = f"lot « {o.lot} » créé, mais son ordre n'est pas enregistré : {getattr(err, 'detail', err)}"
                    raise ValueError(msg) from None
            jobs.thumbs(
                job,
                [e for o in opened.lots for e in atelier.photos(o.lot)],
                lambda e: previews.thumb(e.id, e.source_file),
            )

        try:
            return jobs.start("inbox", "boîte d'arrivée", work).to_dict()
        except ValueError:
            raise HTTPException(409, "une analyse est déjà en cours") from None

    @r.get("/jobs")
    def open_jobs():
        """Ouvertures de lots en cours et récentes (30 min) : étape, avancement, compte rendu, erreur."""
        return {"jobs": jobs.list()}

    # --- lots de l'atelier ---
    @r.get("/lots")
    def atelier_lots():
        """Lots de l'atelier et leur avancement ; `next` : rang de la première photo à vérifier."""
        p, error = plan()
        return _json({"lots": [_lot_out(name, photos, p) for name, photos in lots(p)], "plan_error": error})

    @r.get("/lots/{lid}")
    def atelier_lot(lid: str):
        """Un lot et ses photos, dans l'ordre choisi à l'étape Trier (sinon des noms)."""
        p, error = plan()
        name, photos = lot_or_404(lid, p)
        taken = shot_map(photos, p)
        return _json(
            {
                "lot": _lot_out(name, photos, p),
                "photos": [_photo_out(e, p, i, taken.get(e.id)) for i, e in enumerate(photos)],
                "plan_error": error,
            }
        )

    def lot_or_404(lid: str, p: Plan | None = None) -> tuple[str, list[PhotoEntry]]:
        for name, photos in lots(p):
            if lot_id(name) == lid:
                return name, photos
        raise HTTPException(404, "lot introuvable")

    @r.put("/lots/{lid}/order")
    def order_lot(lid: str, req: PhotoIds):
        """Ordre des photos du lot (étape Trier) : exactement toutes ses photos, mises de côté comprises."""
        name, photos = lot_or_404(lid)
        by_id = {e.id: e.stem for e in photos}
        ids = list(dict.fromkeys(req.ids))
        if sorted(ids) != sorted(by_id):
            raise HTTPException(409, "l'ordre doit reprendre exactement les photos du lot (rechargez la page)")
        stems = [by_id[i] for i in ids]

        def fn(pl: Plan) -> None:
            pl.lots[name] = stems

        change(fn)
        return atelier_lot(lid)

    def set_kind(name: str, kind: str) -> None:
        def fn(pl: Plan) -> None:
            pl.kinds[name] = kind  # présent = choisi

        change(fn)

    @r.put("/lots/{lid}/kind")
    def lot_kind(lid: str, req: KindBody):
        """Nature du lot : `scans` ou `phone`. Ne touche à aucune photo : elle ne joue qu'à l'export."""
        name, _ = lot_or_404(lid)
        try:
            set_kind(name, req.kind)
        except InvalidFile as e:
            raise HTTPException(409, f"plan.json illisible, à corriger à la main : {e.reason}") from None
        return atelier_lot(lid)

    @r.post("/lots/{lid}/sort-by-date")
    def lot_sort_by_date(lid: str):
        """Remet les photos du lot dans l'ordre de leur date de prise de vue (EXIF), sans date à la fin."""
        name, _ = lot_or_404(lid)
        try:
            sort_by_date(name)
        except InvalidFile as e:
            raise HTTPException(409, f"plan.json illisible, à corriger à la main : {e.reason}") from None
        return atelier_lot(lid)

    @r.post("/lots/{lid}/archive")
    def archive_lot(lid: str):
        """Archive le lot entier sans l'exporter : il disparaît de l'atelier."""
        name, _ = lot_or_404(lid)
        if any(j["running"] and (not j["atelier_lots"] or lid in j["atelier_lots"]) for j in jobs.list()):
            raise HTTPException(409, "une analyse est en cours : réessayez quand elle sera terminée")
        try:
            archived, warnings = runner.archive_lot(name)
        except Busy as e:
            raise HTTPException(409, str(e)) from None
        except InvalidFile as e:
            raise HTTPException(409, f"plan.json illisible, à corriger à la main : {e.reason}") from None
        return {"archived": archived, "warnings": warnings}

    @r.post("/lots/{lid}/check")
    def check_lot(lid: str):
        """Valide d'un coup les photos du lot encore à vérifier (celles qu'on ne retouche pas) ; une photo en échec
        (JSON illisible) n'arrête pas les autres."""
        _, photos = lot_or_404(lid)
        updated, failed = 0, []
        for e in photos:
            if e.error:
                failed.append({"id": e.id, "error": e.error})
                continue
            if e.data.state != PhotoState.TODO:
                continue
            try:
                atelier.write_photo(e.key, e.data.model_copy(update={"state": PhotoState.CHECKED}))
                updated += 1
            except (InvalidFile, ValueError, OSError) as err:
                failed.append({"id": e.id, "error": getattr(err, "reason", str(err))})
        return {"updated": updated, "failed": failed}

    # --- photos ---
    @r.get("/photos/{uid}")
    def photo(uid: str):
        e, p = find(uid), plan()[0]
        return _photo_out(e, p, rank_of(e, p), shot_map([e], p).get(e.id))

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
            if "place" in update and "geo" not in update:
                update["geo"] = None  # lieu changé sans coordonnées : les anciennes ne valent plus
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
        if update.get("geo"):
            remember(data.place, data.geo)
        p = plan()[0]
        return _photo_out(e, p, rank_of(e, p), shot_map([e], p).get(e.id))

    @r.get("/photos/{uid}/thumb")
    def thumb(uid: str, v: str | None = None):
        """Vignette ; avec `v` (version donnée par les listes de photos), gardée par le navigateur sans revalidation."""
        e = find(uid)
        try:
            return FileResponse(
                previews.thumb(e.id, e.source_file), media_type="image/webp", headers=IMMUTABLE if v else NO_CACHE
            )
        except (OSError, RuntimeError) as err:
            raise HTTPException(422, f"image illisible : {err}") from None

    @r.get("/photos/{uid}/image")
    def image(uid: str, wb: str | None = None, exposure: float | None = None):
        """Aperçu dans le repère de l'original (sans rotation) ; `X-Galadriel-Source` `preview` : RAW non développé.
        `wb` et `exposure` : réglages RAW à essayer, à la place de ceux du JSON (l'aperçu suit le curseur sans attendre
        l'enregistrement)."""
        e = find(uid)
        raw = e.data.raw
        if wb is not None or exposure is not None:
            try:
                raw = normalize_raw({k: v for k, v in (("wb", wb), ("exposure", exposure)) if v is not None})
            except ValueError as err:
                raise HTTPException(422, str(err)) from None
        try:
            path, source = previews.image(e.id, e.source_file, raw)
        except (OSError, RuntimeError) as err:
            raise HTTPException(422, f"image illisible : {err}") from None
        return FileResponse(path, media_type="image/jpeg", headers={**NO_CACHE, "X-Galadriel-Source": source})

    @r.get("/photos/{uid}/rendered")
    def rendered(uid: str):
        """Aperçu du résultat enregistré : recadrage, rotation, miroir, noir et blanc (calculé sur l'aperçu)."""
        e = find(uid)
        d = e.data
        try:
            path, _ = previews.image(e.id, e.source_file, d.raw)
            with Image.open(path) as src:
                img = src.convert("RGB")
        except (OSError, RuntimeError) as err:
            raise HTTPException(422, f"image illisible : {err}") from None
        if d.corners:
            img = warp_quad(img, d.corners)
        img = rotate_image(img, d.rotate)
        if d.flip:
            img = ImageOps.mirror(img)
        if d.bw:
            img = img.convert("L")
        buf = io.BytesIO()
        img.save(buf, "JPEG", quality=90)
        return Response(buf.getvalue(), media_type="image/jpeg", headers=NO_CACHE)

    @r.post("/photos/{uid}/detect")
    def detect(uid: str, mode: str | None = None):
        """Bords détectés, coins normalisés dans le repère de l'original ; `null` si rien de convaincant."""
        e = find(uid)
        mode = mode or e.data.detect_mode
        if mode not in DETECT_MODES:
            raise HTTPException(422, f"mode de détection inconnu : {mode}")
        try:
            path, _ = previews.image(e.id, e.source_file, e.data.raw)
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

    # --- plan : groupes communs à tous les lots ---
    def entries() -> dict[str, PhotoEntry]:
        return {e.key: e for _, photos in lots() for e in photos}

    def read_plan_or_409() -> Plan:
        try:
            return atelier.read_plan()
        except InvalidFile as e:
            raise HTTPException(409, f"plan.json illisible, à corriger à la main : {e.reason}") from None

    def change(fn: Callable[[Plan], None]) -> Plan:
        """Modifie le plan sous verrou ; règle du plan enfreinte (dossier déjà pris…) : 409."""
        try:
            return atelier.update_plan(fn)
        except InvalidFile as e:
            raise HTTPException(409, f"plan.json illisible, à corriger à la main : {e.reason}") from None
        except ValueError as e:
            raise HTTPException(409, _first_error(e)) from None

    def group_in(pl: Plan, gid: str) -> Group:
        g = pl.group(gid)
        if g is None:
            raise HTTPException(404, "groupe introuvable")
        return g

    def build_group(body: GroupBody, base: Group | None = None) -> Group:
        """Groupe validé (date, label, chemin) ; valeur invalide : 422."""
        fields = body.model_dump(exclude_unset=True)
        if base is None and not (fields.get("date") and fields.get("label")):
            raise HTTPException(422, "date et label requis")
        try:
            if "date" in fields:
                if not fields["date"]:
                    raise ValueError("date requise (l'année au moins)")
                fields["date"] = PartialDate.parse(fields["date"])
            if "label" in fields and not fields["label"]:
                raise ValueError("label requis")
            if base and "place" in fields and "geo" not in fields and fields["place"] != base.place:
                fields["geo"] = None  # lieu changé sans coordonnées : les anciennes ne valent plus
            data = {**(base.model_dump() if base else {}), **fields}
            return Group.model_validate(data)
        except ValueError as e:
            raise HTTPException(422, _first_error(e)) from None

    def resolve(ids: list[str], index: dict[str, PhotoEntry]) -> list[PhotoEntry]:
        by_id = {e.id: e for e in index.values()}
        missing = [i for i in ids if i not in by_id]
        if missing:
            raise HTTPException(404, f"photo introuvable : {missing[0]}")
        return [by_id[i] for i in dict.fromkeys(ids)]

    @r.get("/plan")
    def get_plan():
        """Groupes du plan, dans l'ordre des chemins."""
        p, error = plan()
        index = entries()
        groups = sorted(p.groups, key=lambda g: g.path.as_posix().casefold())
        return _json({"groups": [_group_out(g, index, library) for g in groups], "plan_error": error})

    @r.get("/photos")
    def all_photos(state: PhotoState | None = None):
        """Photos de tous les lots (lot puis nom), éventuellement d'un seul état."""
        p, error = plan()
        wanted = [
            (i, e)
            for _, photos in lots()
            for i, e in enumerate(photos)
            if state is None or (e.data.state == state and not e.error)
        ]
        taken = shot_map([e for _, e in wanted], p)
        out = [_photo_out(e, p, i, taken.get(e.id)) for i, e in wanted]
        return _json({"photos": out, "plan_error": error})

    @r.get("/groups/{gid}")
    def get_group(gid: str):
        """Un groupe et ses photos dans l'ordre d'export."""
        p = read_plan_or_409()
        g = group_in(p, gid)
        index = entries()
        ranks = {e.key: i for _, photos in lots() for i, e in enumerate(photos)}
        taken = shot_map([index[k] for k in g.photos if k in index], p)
        photos = [_photo_out(index[k], p, ranks[k], taken.get(index[k].id)) for k in g.photos if k in index]
        return _json({"group": _group_out(g, index, library), "photos": photos})

    @r.post("/groups", status_code=201)
    def create_group(body: GroupBody):
        g = build_group(body)
        change(lambda pl: pl.groups.append(g))
        remember(g.place, g.geo)
        return _group_out(g, entries(), library)

    @r.patch("/groups/{gid}")
    def edit_group(gid: str, body: GroupBody):
        """Date, label, lieu du groupe ; les photos qui ont les leurs les gardent."""
        new: list[Group] = []

        def fn(pl: Plan) -> None:
            i = pl.groups.index(group_in(pl, gid))
            pl.groups[i] = build_group(body, pl.groups[i])
            new.append(pl.groups[i])

        change(fn)
        if body.geo:
            remember(new[0].place, new[0].geo)
        return _group_out(new[0], entries(), library)

    @r.delete("/groups/{gid}", status_code=204)
    def delete_group(gid: str):
        """Supprime le groupe : ses photos repassent « sans groupe » (rien n'est supprimé sur le disque)."""
        change(lambda pl: pl.groups.remove(group_in(pl, gid)))
        return Response(status_code=204)

    @r.post("/groups/{gid}/photos")
    def add_photos(gid: str, req: PhotoIds):
        """Ajoute des photos vérifiées à la fin du groupe, dans l'ordre donné ; retirées de leur autre groupe."""
        index = entries()
        add = resolve(req.ids, index)
        bad = [e.stem for e in add if e.data.state != PhotoState.CHECKED or e.error]
        if bad:
            raise HTTPException(409, f"seules les photos vérifiées se regroupent : {', '.join(bad[:5])}")
        keys = [e.key for e in add]

        def fn(pl: Plan) -> None:
            g = group_in(pl, gid)
            for other in pl.groups:
                if other is not g:
                    other.photos[:] = [k for k in other.photos if k not in keys]
            g.photos[:] = g.photos + [k for k in keys if k not in g.photos]  # déjà dans le groupe : garde sa place

        p = change(fn)
        return _group_out(group_in(p, gid), index, library)

    @r.post("/groups/{gid}/photos/remove")
    def remove_photos(gid: str, req: PhotoIds):
        index = entries()
        keys = {e.key for e in resolve(req.ids, index)}

        def fn(pl: Plan) -> None:
            g = group_in(pl, gid)
            g.photos[:] = [k for k in g.photos if k not in keys]

        p = change(fn)
        return _group_out(group_in(p, gid), index, library)

    @r.put("/groups/{gid}/order")
    def reorder(gid: str, req: PhotoIds):
        """Nouvel ordre : exactement les photos présentes du groupe ; les clés sans image restent à la fin."""
        index = entries()
        keys = [e.key for e in resolve(req.ids, index)]

        def fn(pl: Plan) -> None:
            g = group_in(pl, gid)
            present = [k for k in g.photos if k in index]
            if sorted(keys) != sorted(present):
                raise HTTPException(409, "l'ordre doit reprendre exactement les photos du groupe (rechargez la page)")
            g.photos[:] = keys + [k for k in g.photos if k not in index]

        p = change(fn)
        return _group_out(group_in(p, gid), index, library)

    # --- lieux : déjà utilisés, puis GeoNames (homelab#414) ---
    def remember(place: str | None, g: Geo | None) -> None:
        try:
            recent.add(place, g)
        except OSError:
            pass  # la liste des lieux récents n'est qu'une aide à la saisie

    @r.get("/places")
    def places(q: str = "", limit: int = Query(8, ge=1, le=30)):
        """Lieux proposés pour `q` : les lieux récents (choisis avec des coordonnées), ceux déjà utilisés (groupes de
        l'atelier, bibliothèque), puis les lieux GeoNames ; `q` vide : les lieux récents seulement. `available` : faux
        tant que GeoNames n'est pas importé (`make geonames-import`)."""
        key = geo.normalize(q)
        used: dict[tuple[str, float, float], dict] = {}

        def keep(pl: str, g: Geo) -> None:
            k = (pl, round(g.lat, 4), round(g.lon, 4))
            used.setdefault(k, {"place": pl, "label": g.label or pl, "geo": _geo(g), "used": True})

        for pl, g in recent.list(q, limit):
            keep(pl, g)
        if key:
            seen: list[tuple[str, Geo]] = [(g.place, g.geo) for g in plan()[0].groups if g.place and g.geo]
            with runner.db.session() as s:
                rows = s.execute(
                    select(Photo.place, Photo.lat, Photo.lon)
                    .where(Photo.place.is_not(None), Photo.lat.is_not(None))
                    .distinct()
                    .limit(5000)
                ).all()
            seen += [(pl, Geo(lat=lat, lon=lon)) for pl, lat, lon in rows]
            for pl, g in seen:
                if f" {geo.normalize(pl)}".find(f" {key}") >= 0:
                    keep(pl, g)
        mine = list(used.values())[: limit if not key else max(3, limit // 2)]
        taken = {(round(m["geo"]["lat"], 4), round(m["geo"]["lon"], 4)) for m in mine}
        found = [
            {
                "place": p.name,
                "label": p.label,
                "geo": {"lat": p.lat, "lon": p.lon, "id": p.id, "label": p.label},
                "used": False,
            }
            for p in (geo.search(geodb, q, limit) if key and geodb else [])
            if (round(p.lat, 4), round(p.lon, 4)) not in taken
        ]
        return {"available": bool(geodb) and geo.available(geodb), "places": [*mine, *found][:limit]}

    # --- exécution du plan ---
    @r.get("/execute/preview")
    def execute_preview(group: Annotated[list[str] | None, Query()] = None):
        """Récapitulatif : groupes demandés (absents = tous les groupes prêts), fichiers et métadonnées écrits,
        photos laissées dans l'atelier, écartées archivées ; `ready` : identifiants des groupes prêts."""
        try:
            prepared, discarded, ready = runner.preview(group)
        except InvalidFile as e:
            raise HTTPException(409, f"plan.json illisible, à corriger à la main : {e.reason}") from None
        except KeyError:
            raise HTTPException(404, "groupe introuvable") from None
        return {
            "groups": [_prepared_out(p) for p in prepared],
            "total": sum(len(p.items) for p in prepared),
            "discarded": [{"lot": lot, "count": len(es)} for lot, es in sorted(discarded.items())],
            "ready": ready,
            "running": runner.running,
            "exiftool": exiftool_available(),
        }

    @r.post("/execute", status_code=202)
    def execute(body: RunBody):
        """Lance l'exécution en tâche de fond ; suivre avec `GET /execute`."""
        if not exiftool_available():
            raise HTTPException(503, "exiftool absent")
        try:
            runner.start(body.groups)
        except Busy as e:
            raise HTTPException(409, str(e)) from None
        except InvalidFile as e:
            raise HTTPException(409, f"plan.json illisible, à corriger à la main : {e.reason}") from None
        except KeyError:
            raise HTTPException(404, "groupe introuvable") from None
        except ValueError as e:
            raise HTTPException(422, str(e)) from None
        return runner.status()

    @r.get("/execute")
    def execute_status():
        """Progression et résultat de la dernière exécution (depuis le démarrage de l'API)."""
        return runner.status()

    return r


_first_error = first_error  # nom historique dans ce module


def _file_date(e: PhotoEntry) -> datetime | None:
    """Date de modification du fichier dont on lit l'EXIF, lue dans l'index de l'atelier (homelab#479)."""
    stamp = e.stamps.get(source_of(e).name)
    return datetime.fromtimestamp(stamp[1] / 1e9) if stamp else None


def _remove(plan: Plan, key: str) -> None:
    for g in plan.groups:
        if key in g.photos:
            g.photos.remove(key)
