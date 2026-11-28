"""API FastAPI de Galadriel."""
from __future__ import annotations

import os
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .config import Settings
from .images import detect_corners, load_image
from .metadata import Metadata, exiftool_available
from .service import Service


class ExportRequest(BaseModel):
    corners: list[tuple[float, float]] | None = Field(
        None, min_length=4, max_length=4, description="4 coins normalisés (0..1) : HG, HD, BD, BG ; absent = image entière"
    )
    group: str
    metadata: Metadata = Metadata()


def create_app(settings: Settings | None = None) -> FastAPI:
    svc = Service(settings or Settings.from_env())
    app = FastAPI(title="Galadriel", version="0.1.0")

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
    def preview(pid: str):
        _get(pid)
        return Response(svc.preview(pid), media_type="image/jpeg")

    @app.post("/api/photos/{pid}/detect")
    def detect(pid: str):
        img = load_image(_get(pid))
        return {"corners": detect_corners(img)}

    @app.post("/api/photos/{pid}/export")
    def export(pid: str, req: ExportRequest):
        _get(pid)
        try:
            dest = svc.export(pid, req.corners, req.group, req.metadata)
        except ValueError as e:
            raise HTTPException(422, str(e)) from None
        except RuntimeError as e:
            raise HTTPException(500, str(e)) from None
        return {"path": dest.relative_to(svc.s.export).as_posix()}

    static = os.environ.get("GALADRIEL_STATIC")
    if static and Path(static).is_dir():
        app.mount("/", StaticFiles(directory=static, html=True), name="web")
    return app

