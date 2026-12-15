"""API des comptes : `/api/auth/*`, `/api/account/*`, `/api/users/*`, et la garde de toutes les routes.

La garde est une dépendance globale de l'application (`guard`) : elle lit le motif de la route correspondante, le
classe avec `policy.ROUTES` (tout ce qui n'est pas classé est refusé), authentifie par le cookie de session et vérifie
le profil. Les droits sont vérifiés par le serveur sur chaque requête : l'interface ne fait que masquer.
"""

from __future__ import annotations

from datetime import UTC
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from ..config import Settings
from ..db.core import User
from .limits import ip_key
from .policy import ALLOWED_BEFORE_PASSWORD_CHANGE, authorize, level_of
from .service import AuthError, AuthService

COOKIE = "galadriel_session"
# Envoyé par l'interface sur ce qu'elle demande sans que personne s'en serve (rafraîchissements) :
# la session reste telle quelle.
BACKGROUND_HEADER = "x-galadriel-background"


def _trusted_proxy(request: Request, settings: Settings) -> bool:
    return bool(settings.trust_proxy) and request.client is not None and request.client.host == settings.trust_proxy


def client_ip(request: Request, settings: Settings) -> str:
    host = request.client.host if request.client else ""
    if _trusted_proxy(request, settings):
        forwarded = request.headers.get("x-forwarded-for", "")
        if forwarded:
            # le dernier maillon est celui que le proxy de confiance a ajouté lui-même
            return forwarded.split(",")[-1].strip() or host
    return host


def cookie_secure(request: Request, settings: Settings) -> bool:
    if settings.cookie_secure is not None:
        return settings.cookie_secure
    scheme = request.url.scheme
    if _trusted_proxy(request, settings):
        scheme = request.headers.get("x-forwarded-proto", scheme).split(",")[-1].strip()
    return scheme == "https"


def user_dto(user: User) -> dict:
    return {
        "id": user.id,
        "username": user.username,
        "email": user.email,
        "name": user.name,
        "profile": user.profile.value,
        "must_change_password": bool(user.must_change_password),
        "created_at": user.created_at,
        "last_login_at": user.last_login_at,
    }


def _fail(e: AuthError) -> HTTPException:
    headers = {"Retry-After": str(e.retry_after)} if e.retry_after else None
    return HTTPException(e.status, e.code, headers=headers)


def guard(auth: AuthService, settings: Settings):
    """Dépendance globale : authentifie et autorise chaque requête, sinon 401 / 403."""

    def check(request: Request) -> None:
        route = request.scope.get("route")
        pattern = getattr(route, "path", None) or getattr(route, "path_format", "")
        method = request.method
        level = level_of(method, pattern)
        if level is None:
            # route non classée : refusée à tous, administrateur compris (voir policy.py)
            raise HTTPException(403, "forbidden")
        if level == "public":
            return
        if level == "shared":
            # La garde du partage décide (dépendance de la route) ; la session, si elle existe, l'identifie.
            seen = auth.session_user(
                request.cookies.get(COOKIE),
                ip=client_ip(request, settings),
                user_agent=request.headers.get("user-agent"),
                background=request.headers.get(BACKGROUND_HEADER) == "1",
            )
            if seen is not None and not seen[0].must_change_password:
                request.state.user, request.state.session_id = seen
            return
        found = auth.session_user(
            request.cookies.get(COOKIE),
            ip=client_ip(request, settings),
            user_agent=request.headers.get("user-agent"),
            background=request.headers.get(BACKGROUND_HEADER) == "1",
        )
        if found is None:
            raise HTTPException(401, "unauthorized")
        user, session_id = found
        # l'attribut SameSite=Strict du cookie fait l'essentiel ; en plus, une requête qui modifie quelque chose et que
        # le navigateur dit venir d'un autre site est refusée
        if method not in ("GET", "HEAD", "OPTIONS") and request.headers.get("sec-fetch-site") == "cross-site":
            raise HTTPException(403, "cross_site")
        if user.must_change_password and (method, pattern) not in ALLOWED_BEFORE_PASSWORD_CHANGE:
            raise HTTPException(403, "password_change_required")
        if not authorize(user.profile.value, method, pattern):
            raise HTTPException(403, "forbidden")
        request.state.user = user
        request.state.session_id = session_id

    return check


class Login(BaseModel):
    username: str = Field(max_length=200)
    password: str = Field(max_length=1000)


class PasswordChange(BaseModel):
    current_password: str | None = Field(default=None, max_length=1000)
    new_password: str = Field(max_length=1000)


class NewUser(BaseModel):
    username: str = Field(max_length=200)
    name: str | None = Field(default=None, max_length=120)
    email: str | None = Field(default=None, max_length=254)
    profile: str = "viewer"


class UserPatch(BaseModel):
    username: str | None = Field(default=None, max_length=200)
    name: str | None = Field(default=None, max_length=120)
    email: str | None = Field(default=None, max_length=254)  # "" efface l'adresse
    profile: str | None = None


def current(request: Request) -> User:
    return request.state.user


CurrentUser = Annotated[User, Depends(current)]


def create_router(auth: AuthService, settings: Settings) -> APIRouter:
    router = APIRouter()

    def _set_cookie(request: Request, response: Response, token: str) -> None:
        ends = auth.session_ends(token)
        response.set_cookie(
            COOKIE,
            token,
            httponly=True,
            samesite="strict",
            secure=cookie_secure(request, settings),
            path="/",
            expires=ends.replace(tzinfo=UTC) if ends else None,  # date UTC avec fuseau, exigée par Starlette
        )

    @router.get("/api/auth/status")
    def status(request: Request):
        """Premier écran : connecté ou non, et si l'instance n'a encore aucun compte (propriétaire à créer par la
        console)."""
        found = auth.session_user(request.cookies.get(COOKIE), background=True)
        user = found[0] if found else None
        return {
            "authenticated": user is not None,
            "user": user_dto(user) if user else None,
            "no_accounts": user is None and auth.count_accounts() == 0,
            # attribut Secure du cookie qu'une connexion recevrait ici : refusé par le navigateur en http
            "cookie_secure": cookie_secure(request, settings),
        }

    @router.post("/api/auth/login")
    def login(body: Login, request: Request, response: Response):
        try:
            user, token = auth.login(
                body.username, body.password, ip_key(client_ip(request, settings)), request.headers.get("user-agent")
            )
        except AuthError as e:
            raise _fail(e) from None
        _set_cookie(request, response, token)
        return user_dto(user)

    @router.post("/api/auth/logout")
    def logout(request: Request, response: Response):
        auth.close_session(request.cookies.get(COOKIE))
        response.delete_cookie(COOKIE, path="/", secure=cookie_secure(request, settings), samesite="strict")
        return {"ok": True}

    @router.get("/api/auth/me")
    def me(user: CurrentUser):
        return user_dto(user)

    @router.post("/api/account/password")
    def change_password(body: PasswordChange, request: Request, user: CurrentUser):
        try:
            auth.change_password(user, body.current_password, body.new_password, request.state.session_id)
        except AuthError as e:
            raise _fail(e) from None
        return {"ok": True}

    @router.get("/api/account/sessions")
    def sessions(request: Request, user: CurrentUser):
        return [
            {
                "id": s.id,
                "created_at": s.created_at,
                "last_seen_at": s.last_seen_at,
                "expires_at": s.expires_at,
                "ip": s.ip,
                "user_agent": s.user_agent,
                "current": s.id == request.state.session_id,
            }
            for s in auth.list_sessions(user.id)
        ]

    @router.delete("/api/account/sessions/{session_id}")
    def close_session(session_id: str, request: Request, response: Response, user: CurrentUser):
        if not auth.delete_session(user.id, session_id):
            raise HTTPException(404, "session_not_found")
        if session_id == request.state.session_id:
            response.delete_cookie(COOKIE, path="/", secure=cookie_secure(request, settings), samesite="strict")
        return {"ok": True}

    # --- gestion des comptes de l'instance (admin) ---------------------------------------------------------------

    @router.get("/api/users")
    def list_users():
        return [user_dto(u) for u in auth.list_users()]

    @router.post("/api/users", status_code=201)
    def create_user(body: NewUser):
        try:
            user, password = auth.create_user(body.username, body.name, body.profile, body.email)
        except AuthError as e:
            raise _fail(e) from None
        return {"user": user_dto(user), "temporary_password": password}

    @router.patch("/api/users/{user_id}")
    def update_user(user_id: int, body: UserPatch, acting: CurrentUser):
        try:
            user = auth.update_user(
                user_id, name=body.name, username=body.username, profile=body.profile, email=body.email, acting=acting
            )
        except AuthError as e:
            raise _fail(e) from None
        return user_dto(user)

    @router.delete("/api/users/{user_id}")
    def delete_user(user_id: int, acting: CurrentUser):
        try:
            auth.delete_user(user_id, acting=acting)
        except AuthError as e:
            raise _fail(e) from None
        return {"ok": True}

    @router.post("/api/users/{user_id}/reset-password")
    def reset_password(user_id: int):
        try:
            password = auth.reset_password(user_id)
        except AuthError as e:
            raise _fail(e) from None
        return {"temporary_password": password}

    return router
