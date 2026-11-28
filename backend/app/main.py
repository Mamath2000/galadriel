"""API FastAPI de Galadriel."""

from __future__ import annotations

import io
import os
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles
from PIL import Image
from pydantic import BaseModel, Field

from .atelier import Atelier
from .atelier.api import create_router as atelier_router
from .atelier.inbox import Inbox
from .atelier.previews import Previews
from .config import Settings
from .db import Database
from .images import DETECT_MODES, detect_corners
from .library import Scanner
from .library.api import create_router as library_router
from .library.job import ScanJob
from .metadata import Metadata, exiftool_available
from .service import Service, safe_group


class ExportRequest(BaseModel):
    corners: list[tuple[float, float]] | None = Field(
        None,
        min_length=4,
        max_length=4,
        description="4 coins normalisés (0..1) : HG, HD, BD, BG ; absent = image entière",
    )
    group: str
    metadata: Metadata = Metadata()
    rotate: int = Field(0, description="Rotation horaire appliquée avant le recadrage : 0, 90, 180 ou 270")


class BatchRequest(BaseModel):
    ids: list[str] = Field(min_length=1, max_length=500)
    group: str
    metadata: Metadata = Metadata()
    auto_crop: bool = True
    rotate: int = 0
    mode: str = Field("auto", description="Détection : auto, paper ou slide")


def _rotation(value: int) -> int:
    if value not in (0, 90, 180, 270):
        raise HTTPException(422, "rotation : 0, 90, 180 ou 270")
    return value


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings.from_env()
    svc = Service(settings)
    # Index de la bibliothèque : migrations appliquées au démarrage (une seule instance de l'API).
    db = Database(settings.database_url)
    db.upgrade()
    app = FastAPI(title="Galadriel", version="0.1.0")
    app.state.db = db
    scan_job = ScanJob(lambda: Scanner(db, settings.library, settings.thumbs))
    app.state.scan_job = scan_job
    app.include_router(
        library_router(db, settings.library, settings.thumbs, settings.data / "library-previews", scan_job)
    )

    app.include_router(
        atelier_router(
            Inbox(settings.inbox, Atelier(settings.atelier)),
            Previews(settings.data / "atelier-previews"),
            settings.library,
        )
    )

    def _get(pid: str) -> Path:
        try:
            return svc.path_of(pid)
        except FileNotFoundError:
            raise HTTPException(404, "photo introuvable") from None

    @app.get("/api/health")
    def health():
        return {"status": "ok", "exiftool": exiftool_available()}

    @app.get("/api/photos")
    def photos():
        return svc.list_photos()

    @app.get("/api/photos/{pid}/preview")
    def preview(pid: str, rotate: int = 0):
        _get(pid)
        try:
            data, source = svc.preview(pid, rotate=_rotation(rotate))
        except RuntimeError as e:
            raise HTTPException(422, str(e)) from None
        return Response(data, media_type="image/jpeg", headers={"X-Galadriel-Source": source})

    @app.get("/api/photos/{pid}/info")
    def info(pid: str):
        """Source de l'image affichée : `preview` signale un RAW non développé (aperçu intégré utilisé)."""
        _get(pid)
        try:
            _, source = svc.preview(pid)
        except RuntimeError as e:
            raise HTTPException(422, str(e)) from None
        return {"source": source}

    @app.post("/api/photos/{pid}/detect")
    def detect(pid: str, rotate: int = 0, mode: str = "auto"):
        if mode not in DETECT_MODES:
            raise HTTPException(422, f"mode de détection inconnu : {mode}")
        _get(pid)
        try:
            data, _ = svc.preview(
                pid, rotate=_rotation(rotate)
            )  # l'aperçu en cache suffit : la détection réduit l'image
        except RuntimeError as e:
            raise HTTPException(422, str(e)) from None
        with Image.open(io.BytesIO(data)) as img:
            return {"corners": detect_corners(img.convert("RGB"), mode)}

    @app.post("/api/photos/{pid}/export")
    def export(pid: str, req: ExportRequest):
        _get(pid)
        try:
            dest = svc.export(pid, req.corners, req.group, req.metadata, rotate=_rotation(req.rotate))
        except ValueError as e:
            raise HTTPException(422, str(e)) from None
        except RuntimeError as e:
            raise HTTPException(500, str(e)) from None
        return {"path": dest.relative_to(svc.s.export).as_posix()}

    @app.post("/api/batch/export")
    def batch_export(req: BatchRequest):
        """Applique le même groupe et les mêmes métadonnées à plusieurs photos ; un échec n'arrête pas le lot."""
        try:
            safe_group(req.group)
        except ValueError as e:
            raise HTTPException(422, str(e)) from None
        if req.mode not in DETECT_MODES:
            raise HTTPException(422, f"mode de détection inconnu : {req.mode}")
        rotate = _rotation(req.rotate)
        results = []
        for pid in dict.fromkeys(req.ids):
            try:
                dest = svc.export(
                    pid, None, req.group, req.metadata, auto_crop=req.auto_crop, rotate=rotate, mode=req.mode
                )
                results.append({"id": pid, "path": dest.relative_to(svc.s.export).as_posix()})
            except FileNotFoundError:
                results.append({"id": pid, "error": "photo introuvable"})
            except Exception as e:  # noqa: BLE001 - on rapporte l'erreur photo par photo
                results.append({"id": pid, "error": str(e)})
        return {
            "results": results,
            "ok": sum("path" in r for r in results),
            "failed": sum("error" in r for r in results),
        }

    @app.post("/api/library/scan", status_code=202)
    def start_scan():
        """Lance l'indexation de la bibliothèque en tâche de fond (incrémentale)."""
        if not settings.library.is_dir():
            raise HTTPException(503, "bibliothèque introuvable")
        if not exiftool_available():
            raise HTTPException(503, "exiftool absent")
        if not scan_job.start():
            raise HTTPException(409, "un scan est déjà en cours")
        return scan_job.status()

    @app.get("/api/library/scan")
    def scan_status():
        return scan_job.status()

    static = os.environ.get("GALADRIEL_STATIC")
    if static and Path(static).is_dir():
        app.mount("/", StaticFiles(directory=static, html=True), name="web")
    return app
