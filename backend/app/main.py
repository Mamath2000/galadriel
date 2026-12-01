"""API FastAPI de Galadriel."""

from __future__ import annotations

import os
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from .atelier import Atelier
from .atelier.api import create_router as atelier_router
from .atelier.execute import PlanRun
from .atelier.inbox import Inbox
from .atelier.previews import Previews
from .auth.api import create_router as auth_router
from .auth.api import guard
from .auth.service import AuthService
from .config import Settings
from .db import Database
from .errors import readable
from .geo.recent import RecentPlaces
from .library import Scanner
from .library.api import create_router as library_router
from .library.job import ScanJob
from .library.ops import LibraryOps
from .library.ops_api import create_router as ops_router
from .library.scope import Scopes
from .library.scope_api import create_router as scope_router
from .metadata import exiftool_available
from .shares import Shares
from .shares import create_router as shares_router


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings.from_env()
    # Index de la bibliothèque : migrations appliquées au démarrage (une seule instance de l'API).
    db = Database(settings.database_url)
    db.upgrade()
    auth = AuthService(db, idle_hours=settings.session_idle_hours, max_days=settings.session_max_days)
    # Garde globale : chaque route de l'API est classée dans auth/policy.py, tout le reste est refusé.
    app = FastAPI(title="Galadriel", version="0.1.0", dependencies=[Depends(guard(auth, settings))])
    app.state.db = db
    app.state.auth = auth
    app.include_router(auth_router(auth, settings))
    auth.purge_expired()
    # Premier démarrage (aucun compte) : mot de passe à usage unique du superadmin, écrit dans les journaux.
    auth.bootstrap_superadmin(reset=settings.reset_superadmin)

    @app.exception_handler(RequestValidationError)
    async def validation_error(_: Request, exc: RequestValidationError):
        """Requête invalide : 422 avec un message lisible (champ et raison), et la liste brute dans `errors`."""
        errs = exc.errors()
        return JSONResponse(
            {"detail": readable(errs[0]) if errs else "requête invalide", "errors": [readable(e) for e in errs]},
            status_code=422,
        )

    scan_job = ScanJob(lambda: Scanner(db, settings.library, settings.thumbs))
    app.state.scan_job = scan_job

    # Opérations sur les fichiers (homelab#421-423) : une opération interrompue par un arrêt est défaite au démarrage.
    ops = LibraryOps(
        db,
        settings.library,
        settings.thumbs,
        settings.data / "library-previews",
        trash_days=settings.trash_days,
        reindex=lambda rels: Scanner(db, settings.library, settings.thumbs).index_files(rels),
    )
    if settings.library.is_dir():
        ops.recover()
        ops.maybe_purge()
    scopes = Scopes(db)
    app.state.scopes = scopes
    app.include_router(
        library_router(
            db,
            settings.library,
            settings.thumbs,
            settings.data / "library-previews",
            scan_job,
            journal=ops.journal,
            scopes=scopes,
        )
    )
    app.include_router(scope_router(db, scopes))

    # Partages (homelab#426, #427) : administration, ouverture d'un lien, et la consultation en lecture seule limitée
    # au périmètre du partage (le même code que la bibliothèque, monté une seconde fois sans ses routes d'écriture).
    shares = Shares(db, settings)
    shares_admin, shares_public, shares_info = shares_router(shares)
    app.include_router(shares_admin)
    app.include_router(shares_public)
    app.include_router(shares_info, dependencies=[Depends(shares.guard)])
    app.include_router(
        library_router(
            db,
            settings.library,
            settings.thumbs,
            settings.data / "library-previews",
            None,
            scopes=scopes,
            prefix="/api/shared/{share_id}",
            shared=True,
        ),
        dependencies=[Depends(shares.guard)],
    )
    app.state.ops = ops
    app.include_router(ops_router(ops))

    atelier = Atelier(settings.atelier)
    previews = Previews(settings.data / "atelier-previews")
    runner = PlanRun(atelier, db, settings.library, settings.archive, settings.thumbs, previews)
    app.state.plan_run = runner
    recent = RecentPlaces(settings.data / "places.json")  # lieux choisis, proposés en premier ensuite
    app.state.inbox = Inbox(settings.inbox, atelier)
    app.include_router(atelier_router(app.state.inbox, previews, settings.library, runner, recent))

    @app.get("/api/health")
    def health():
        return {"status": "ok", "exiftool": exiftool_available()}

    @app.post("/api/library/scan", status_code=202)
    def start_scan():
        """Lance l'indexation de la bibliothèque en tâche de fond (incrémentale)."""
        if not settings.library.is_dir():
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
