"""Droits par profil, décidés sur le motif de la route (`/api/library/photos/{uid}`), jamais sur l'adresse brute.

**Tout ce qui n'est pas classé ici est refusé, administrateur compris** : une nouvelle route doit recevoir un niveau
explicite, et `tests/test_auth_policy.py` échoue tant qu'une route de l'API n'est pas classée.

Niveaux :
  public    sans session : santé, connexion, état de l'authentification, lien reçu par e-mail, lien de partage
  session   tout compte connecté : son compte, son mot de passe, ses sessions
  shared    un partage : la garde du partage décide (compte nommé, administrateur ou cookie d'un lien secret)
  viewer    lecture de la bibliothèque : `viewer` et `admin`
  accounts  gestion des comptes de l'instance : `admin`
  admin     tout le reste : `admin` seulement (écritures, atelier, originaux, modification et suppression de comptes)

Profils (rôles propriétaire, opérateur, lecteur : homelab#460) :
  admin       tout ce qui est classé
  viewer      lecture seule de la bibliothèque (consultation), ni atelier ni originaux ni comptes

La gestion des instances n'est pas ici : elle appartient à la console, une autre application (docs/architecture.md).
"""

from __future__ import annotations

from typing import Literal

Level = Literal["public", "session", "shared", "viewer", "accounts", "admin"]

# (méthode, motif de route) -> niveau
ROUTES: dict[tuple[str, str], Level] = {}


def _add(level: Level, methods: str, *patterns: str) -> None:
    for pattern in patterns:
        for method in methods.split(","):
            ROUTES[(method, pattern)] = level


_add("public", "GET", "/api/health", "/api/auth/status")
_add("public", "POST", "/api/auth/login")
# Mot de passe oublié et liens reçus par e-mail (homelab#458) : le jeton du lien fait foi, essais limités par adresse.
_add("public", "POST", "/api/auth/forgot", "/api/auth/link", "/api/auth/link/password")

_add("session", "POST", "/api/auth/logout", "/api/account/password")
_add("session", "GET", "/api/auth/me", "/api/account/sessions")
_add("session", "DELETE", "/api/account/sessions/{session_id}")

_add("session", "GET", "/api/account/scope")

# Partages (homelab#426, #427). L'ouverture d'un lien secret est publique : le jeton est dans le corps, le mot de passe
# et la limitation des essais sont contrôlés par la route. Les routes `/api/shared/{id}/*` laissent la garde du
# partage décider (compte nommé, administrateur, cookie d'un lien) ; elles ne font que lire.
_add("public", "POST", "/api/shared/open")
_add(
    "shared",
    "GET",
    *(
        f"/api/shared/{{share_id}}/{part}"
        for part in (
            "info",
            "summary",
            "years",
            "years/{year}",
            "photos",
            "photos/{uid}",
            "photos/{uid}/thumb/{size}",
            "photos/{uid}/image",
            "photos/{uid}/download",
            "folders",
            "folders/{folder_id}",
            "tags",
            "search",
        )
    ),
)
_add("viewer", "GET", "/api/shares/mine")
_add("admin", "GET,POST", "/api/shares")
_add("admin", "POST", "/api/shares/preview")
_add("admin", "GET,PATCH,DELETE", "/api/shares/{share_id}")
_add("admin", "POST,DELETE", "/api/shares/{share_id}/secret")

_add("accounts", "GET,POST", "/api/users")
_add("accounts", "POST", "/api/users/{user_id}/reset-password", "/api/users/{user_id}/send-link")
_add("admin", "PATCH,DELETE", "/api/users/{user_id}")
# Périmètre de visibilité d'un viewer (homelab#417).
_add("admin", "GET,PUT", "/api/users/{user_id}/scope")

# Consultation : lecture seule, ouverte au viewer.
_add(
    "viewer",
    "GET",
    "/api/library/albums",
    "/api/library/albums/{album_id}",
    "/api/library/folders",
    "/api/library/folders/{folder_id}",
    "/api/library/photos",
    "/api/library/photos/{uid}",
    "/api/library/photos/{uid}/image",
    "/api/library/photos/{uid}/thumb/{size}",
    "/api/library/scan",
    "/api/library/search",
    "/api/library/summary",
    "/api/library/tags",
    "/api/library/years",
    "/api/library/years/{year}",
    "/api/library/undated",
)

# Écritures de la bibliothèque et fichiers d'origine : admin.
_add("admin", "GET", "/api/library/photos/{uid}/original")
_add(
    "admin",
    "POST",
    "/api/library/albums",
    "/api/library/albums/preview",
    "/api/library/scan",
    "/api/library/tags/apply",
    "/api/library/edit",
)
_add("admin", "GET", "/api/library/places")
_add("admin", "PUT,DELETE", "/api/library/albums/{album_id}")
_add("admin", "PATCH", "/api/library/photos/{uid}")
_add("admin", "PUT,DELETE", "/api/library/photos/{uid}/favorite")

# Opérations sur les fichiers (dossiers, ordre, corbeille, annulation) et leur journal : admin (homelab#421-423).
_add("admin", "GET", "/api/library/ops")
_add("admin", "POST", "/api/library/ops", "/api/library/ops/preview")
_add("admin", "POST", "/api/library/ops/{op_id}/undo", "/api/library/ops/{op_id}/undo/preview")

# Atelier d'import : admin (il manipule les fichiers bruts de la boîte d'arrivée).
_add(
    "admin",
    "GET",
    "/api/atelier/execute",
    "/api/atelier/execute/preview",
    "/api/atelier/groups/{gid}",
    "/api/atelier/inbox",
    "/api/atelier/lots",
    "/api/atelier/lots/{lid}",
    "/api/atelier/photos",
    "/api/atelier/photos/{uid}",
    "/api/atelier/photos/{uid}/image",
    "/api/atelier/photos/{uid}/thumb",
    "/api/atelier/photos/{uid}/rendered",
    "/api/atelier/places",
    "/api/atelier/plan",
    "/api/atelier/tags",
)
_add(
    "admin",
    "POST",
    "/api/atelier/execute",
    "/api/atelier/groups",
    "/api/atelier/groups/{gid}/photos",
    "/api/atelier/groups/{gid}/photos/remove",
    "/api/atelier/inbox/{lot_id}/open",
    "/api/atelier/lots/{lid}/check",
    "/api/atelier/lots/{lid}/sort-by-date",
    "/api/atelier/photos/{uid}/detect",
)
_add("admin", "PATCH", "/api/atelier/groups/{gid}", "/api/atelier/photos/{uid}")
_add("admin", "DELETE", "/api/atelier/groups/{gid}")
_add("admin", "PUT", "/api/atelier/groups/{gid}/order", "/api/atelier/lots/{lid}/order", "/api/atelier/lots/{lid}/kind")

# Ce qu'un compte au mot de passe temporaire peut faire avant de le remplacer.
ALLOWED_BEFORE_PASSWORD_CHANGE = {
    ("POST", "/api/auth/logout"),
    ("GET", "/api/auth/me"),
    ("POST", "/api/account/password"),
}


def level_of(method: str, route: str) -> Level | None:
    """Niveau d'une route, ou None si elle n'est pas classée (donc refusée à tous). HEAD suit GET."""
    method = "GET" if method == "HEAD" else method
    return ROUTES.get((method, route))


def authorize(profile: str, method: str, route: str) -> bool:
    level = level_of(method, route)
    if level is None:
        return False
    if level in ("public", "session", "shared"):
        return True
    if level == "accounts":
        return profile == "admin"
    if level == "viewer":
        return profile in ("admin", "viewer")
    return profile == "admin"
