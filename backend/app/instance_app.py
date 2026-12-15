"""L'application d'une instance : toutes les routes qui touchent à sa photothèque, à ses comptes et à ses partages.

Construite une fois par instance ouverte (`hub.Hub`) : une route n'a accès qu'aux objets reçus ici. Elle n'est jamais
exposée directement : `hub.InstanceRoute` lui transmet les requêtes de ses comptes et de ses partages. La connexion, les
sessions, l'ouverture d'un lien secret et l'interface sont dans l'application frontale (`main.py`).
"""

from __future__ import annotations

from fastapi import Depends, FastAPI, HTTPException, Request

from .atelier.api import create_router as atelier_router
from .auth.api import create_router as users_router
from .auth.api import guard
from .auth.service import AuthService
from .config import Settings
from .db import Database
from .errors import install_validation_handler
from .instance import Instance
from .library.api import create_router as library_router
from .library.ops_api import create_router as ops_router
from .library.scope_api import create_router as scope_router
from .metadata import exiftool_available
from .shares import Shares
from .shares import create_router as shares_router


def create_instance_app(
    instance: Instance, auth: AuthService, shares: Shares, geo: Database, settings: Settings
) -> FastAPI:
    # Garde globale : chaque route de l'API est classée dans auth/policy.py, tout le reste est refusé.
    app = FastAPI(
        title=f"Galadriel, instance {instance.id}",
        dependencies=[Depends(guard(auth, settings))],
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )
    install_validation_handler(app)
    db, paths = instance.db, instance.paths
    scan_job, runner = instance.scan_job, instance.plan_run

    app.include_router(users_router(auth))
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

    # Partages (homelab#426, #427) : administration, et la consultation en lecture seule limitée au périmètre du partage
    # (le même code que la bibliothèque, monté une seconde fois sans ses routes d'écriture).
    shares_admin, shares_info = shares_router(shares)
    app.include_router(shares_admin)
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

    return app
