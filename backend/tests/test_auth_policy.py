"""Droits : toute route de l'API est classée (tout le reste est refusé), et chaque profil voit ce qu'il doit."""

import re

import pytest
from conftest import authed, front_operations, instance_operations, operations

from app.auth.policy import ROUTES, authorize, level_of
from app.main import create_app

# Valeur factice pour chaque paramètre de chemin : on teste la garde, pas la route.
PARAMS = {"{size}": "320", "{year}": "1990", "{user_id}": "99999"}  # jamais le compte testé


# Fermerait la session du compte testé, donc toutes les requêtes suivantes seraient refusées.
LOGOUT = ("POST", "/api/auth/logout")


def concrete(pattern: str) -> str:
    return re.sub(r"\{(\w+)\}", lambda m: PARAMS.get(m.group(0), "1"), pattern)


@pytest.fixture
def app(settings):
    return create_app(settings)


def test_every_route_is_classified_and_every_classified_route_exists(app):
    """Une nouvelle route doit recevoir un niveau ; une faute de frappe dans la table se voit aussi."""
    ops = operations(app)
    assert ops - set(ROUTES) == set(), "routes non classées dans auth/policy.py"
    assert set(ROUTES) - ops == set(), "routes classées qui n'existent pas"


def test_the_front_app_has_no_route_of_an_instance(app):
    """L'application frontale ne fait que connecter et ouvrir un lien secret : tout le reste est dans une instance,
    qui ne connaît que ses données (homelab#459)."""
    front = front_operations(app)
    assert front & instance_operations(app) == set()
    assert {path for _, path in front if not path.startswith(("/api/auth/", "/api/account/"))} == {
        "/api/health",
        "/api/shared/open",
    }


def test_unclassified_route_is_refused_to_everyone():
    assert level_of("GET", "/api/inconnue") is None
    for profile in ("admin", "viewer"):
        assert authorize(profile, "GET", "/api/inconnue") is False


def test_head_follows_get():
    assert level_of("HEAD", "/api/library/summary") == level_of("GET", "/api/library/summary")


def test_anonymous_gets_401_everywhere_except_the_public_routes(app):
    from fastapi.testclient import TestClient

    anonymous = TestClient(app)
    for method, pattern in sorted(operations(app)):
        r = anonymous.request(method, concrete(pattern))
        if ROUTES[(method, pattern)] == "public":
            assert r.status_code != 401, (method, pattern)
        elif ROUTES[(method, pattern)] == "shared":
            # la garde du partage décide : sans accès, 401 (anonyme) ou 404 (partage inconnu), jamais 403 ni 200
            assert r.status_code in (401, 404), (method, pattern, r.status_code)
        else:
            assert r.status_code == 401, (method, pattern, r.status_code)


def test_viewer_reads_the_library_and_is_refused_everything_else(app):
    viewer = authed(app, "viewer")
    for method, pattern in sorted(operations(app) - {LOGOUT}):
        level = ROUTES[(method, pattern)]
        r = viewer.request(method, concrete(pattern))
        if level in ("public", "session", "viewer", "shared"):
            assert r.status_code not in (401, 403), (method, pattern, r.status_code)
        else:
            assert r.status_code == 403, (method, pattern, r.status_code)


def test_admin_can_reach_every_route(app):
    admin = authed(app, "admin")
    for method, pattern in sorted(operations(app)):
        if (method, pattern) == LOGOUT:
            continue
        r = admin.request(method, concrete(pattern))
        assert r.status_code not in (401, 403), (method, pattern, r.status_code)


def test_no_route_manages_instances(app):
    """La gestion des instances appartient à la console, une autre application : Galadriel n'en a aucune route."""
    assert not [p for _, p in operations(app) if "instance" in p or "console" in p]
    assert authorize("superadmin", "GET", "/api/users") is False


def test_originals_and_the_atelier_are_not_for_viewers(app):
    viewer = authed(app, "viewer")
    assert viewer.get("/api/library/photos/abc/original").status_code == 403
    assert viewer.get("/api/atelier/lots").status_code == 403
    assert viewer.patch("/api/library/photos/abc", json={}).status_code == 403
    assert viewer.put("/api/library/photos/abc/favorite").status_code == 403
