"""API FastAPI de Galadriel."""

from __future__ import annotations

import logging
import os
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from .atelier.api import create_router as atelier_router
from .auth.api import create_router as auth_router
from .auth.api import guard
from .auth.service import AuthService
from .config import Settings
from .db import Database
from .errors import readable
from .library.api import create_router as library_router
from .library.ops_api import create_router as ops_router
from .library.scope_api import create_router as scope_router
from .metadata import exiftool_available
from .registry import open_core, served_instance
from .shares import Shares
from .shares import create_router as shares_router


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings.from_env()
    # Trois bases, migrées au démarrage : la base commune (registre, comptes, sessions), les lieux GeoNames (communs,
    # lus seulement) et celle de l'instance servie (GALADRIEL_INSTANCE, qui doit être inscrite au registre).
    core = open_core(settings)
    geo = Database(settings.geo_url, "geo")
    geo.upgrade()
    # L'instance : la photothèque et tout ce qui travaille dessus (homelab#456). Une seule par processus (#459).
    instance = served_instance(settings, core)
    db = instance.db
    auth = AuthService(
        core,
        instance.id,
        forget=instance.forget_user,
        idle_hours=settings.session_idle_hours,
        max_days=settings.session_max_days,
    )
    # Garde globale : chaque route de l'API est classée dans auth/policy.py, tout le reste est refusé.
    app = FastAPI(title="Galadriel", version="0.1.0", dependencies=[Depends(guard(auth, settings))])
    app.state.core = core
    app.state.geo = geo
    app.state.db = db
    app.state.auth = auth
    app.include_router(auth_router(auth, settings))
    auth.purge_expired()
    if auth.count_accounts() == 0:
        logging.getLogger("galadriel").warning(
            "l'instance %r n'a aucun compte : personne ne peut s'y connecter", instance.id
        )

    @app.exception_handler(RequestValidationError)
    async def validation_error(_: Request, exc: RequestValidationError):
        """Requête invalide : 422 avec un message lisible (champ et raison), et la liste brute dans `errors`."""
        errs = exc.errors()
        return JSONResponse(
            {"detail": readable(errs[0]) if errs else "requête invalide", "errors": [readable(e) for e in errs]},
            status_code=422,
        )

    instance.recover()  # une opération interrompue par un arrêt est défaite au démarrage
    paths = instance.paths
    app.state.instance = instance
    app.state.scan_job = instance.scan_job
    app.state.scopes = instance.scopes
    app.state.ops = instance.ops
    app.state.plan_run = instance.plan_run
    app.state.inbox = instance.inbox
    scan_job, runner = instance.scan_job, instance.plan_run

    app.include_router(
        library_router(
            db,
            paths.library,
            paths.thumbs,
            paths.library_previews,
            scan_job,
            journal=instance.ops.journal,
            scopes=instance.scopes,
        )
    )
    app.include_router(scope_router(db, instance.scopes, auth))

    # Partages (homelab#426, #427) : administration, ouverture d'un lien, et la consultation en lecture seule limitée
    # au périmètre du partage (le même code que la bibliothèque, monté une seconde fois sans ses routes d'écriture).
    shares = Shares(db, auth, settings)
    shares_admin, shares_public, shares_info = shares_router(shares)
    app.include_router(shares_admin)
    app.include_router(shares_public)
    app.include_router(shares_info, dependencies=[Depends(shares.guard)])
    app.include_router(
        library_router(
            db,
            paths.library,
            paths.thumbs,
            paths.library_previews,
            None,
            scopes=instance.scopes,
            prefix="/api/shared/{share_id}",
            shared=True,
        ),
        dependencies=[Depends(shares.guard)],
    )
    app.include_router(ops_router(instance.ops))
    app.include_router(
        atelier_router(instance.inbox, instance.previews, paths.library, runner, instance.recent_places, geonames=geo)
    )

    @app.get("/api/health")
    def health():
        return {"status": "ok", "exiftool": exiftool_available()}

    @app.post("/api/library/scan", status_code=202)
    def start_scan():
        """Lance l'indexation de la bibliothèque en tâche de fond (incrémentale)."""
        if not paths.library.is_dir():
            raise HTTPException(503, "bibliothèque introuvable")
        if not exiftool_available():
            raise HTTPException(503, "exiftool absent")
        if runner.running:
            raise HTTPException(409, "une exécution du plan est en cours")
        if not scan_job.start():
            raise HTTPException(409, "un scan est déjà en cours")
        return scan_job.status()

    @app.get("/api/library/scan")
    def scan_status(request: Request):
        status = scan_job.status()
        user = getattr(request.state, "user", None)
        if user is None or user.profile.value != "admin":  # un viewer ne voit pas les chiffres de la bibliothèque
            return {"running": status.get("running", False)}
        return status

    static = os.environ.get("GALADRIEL_STATIC")
    if static and Path(static).is_dir():
        app.mount("/", StaticFiles(directory=static, html=True), name="web")
    return app
