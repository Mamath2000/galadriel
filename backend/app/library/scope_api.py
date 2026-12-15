"""Périmètre de visibilité des comptes viewer (homelab#417) : `/api/users/{id}/scope` (admin), `/api/account/scope`."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, select

from ..audit import record
from ..auth.service import AuthError, AuthService
from ..db import Database
from ..db.core import User, UserProfile
from ..db.models import Folder, Photo, PhotoTag, Tag, UserScope
from .scope import Scope, Scopes


class ScopeBody(BaseModel):
    folders: list[int] = Field(default=[], max_length=500)
    tags: list[int] = Field(default=[], max_length=500)


def create_router(db: Database, scopes: Scopes, auth: AuthService) -> APIRouter:
    r = APIRouter(tags=["périmètres"])

    def describe(user: User) -> dict:
        scope = scopes.of_user(user)
        with db.session() as s:
            folders = []
            for f in s.scalars(select(Folder).where(Folder.id.in_(scope.folder_ids)).order_by(Folder.rel_path)):
                folders.append(
                    {"id": f.id, "rel_path": f.rel_path, "name": f.name or "Archives", "count": _count(s, scope_of(f))}
                )
            tags = []
            for t in s.scalars(select(Tag).where(Tag.id.in_(scope.tag_ids)).order_by(Tag.category, Tag.name)):
                n = s.scalar(select(func.count()).select_from(PhotoTag).where(PhotoTag.tag_id == t.id)) or 0
                tags.append({"id": t.id, "name": t.name, "category": t.category.value, "count": n})
            cond = scope.where(s)
            visible = s.scalar(select(func.count()).select_from(Photo).where(*cond)) or 0
        return {"restricted": scope.restricted, "folders": folders, "tags": tags, "visible": visible}

    def scope_of(folder: Folder) -> Scope:
        return Scope(restricted=True, folder_ids=(folder.id,))

    def _count(s, scope: Scope) -> int:
        return s.scalar(select(func.count()).select_from(Photo).where(*scope.where(s))) or 0

    def viewer(user_id: int) -> User:
        try:
            return auth.get_user(user_id)  # un compte de l'instance, sinon 404
        except AuthError as e:
            raise HTTPException(e.status, e.code) from None

    @r.get("/api/users/{user_id}/scope")
    def get_scope(user_id: int):
        """Ce que voit ce compte : ses dossiers et ses tags, et le nombre de photos que cela fait."""
        return describe(viewer(user_id))

    @r.put("/api/users/{user_id}/scope")
    def put_scope(user_id: int, body: ScopeBody, request: Request):
        """Remplace le périmètre d'un compte viewer ; effectif tout de suite, sans nouvelle connexion."""
        user = viewer(user_id)
        if user.profile is not UserProfile.VIEWER:
            raise HTTPException(409, "un administrateur voit toute la bibliothèque : pas de périmètre")
        folders, tags = sorted(set(body.folders)), sorted(set(body.tags))
        with db.session() as s:
            if set(s.scalars(select(Folder.id).where(Folder.id.in_(folders)))) != set(folders):
                raise HTTPException(422, "dossier inconnu")
            if set(s.scalars(select(Tag.id).where(Tag.id.in_(tags)))) != set(tags):
                raise HTTPException(422, "tag inconnu")
            for row in s.scalars(select(UserScope).where(UserScope.user_id == user_id)):
                s.delete(row)
            s.flush()
            s.add_all([UserScope(user_id=user_id, folder_id=f) for f in folders])
            s.add_all([UserScope(user_id=user_id, tag_id=t) for t in tags])
        out = describe(user)
        actor = getattr(request.state, "user", None)
        record(
            db,
            actor.username if actor else None,
            "account",
            f"Périmètre de {user.username} : {len(folders)} dossier(s), {len(tags)} tag(s), {out['visible']} photos",
        )
        return out

    @r.get("/api/account/scope")
    def my_scope(request: Request):
        """Pour l'interface : le compte est-il restreint, et voit-il quelque chose ?"""
        scope = scopes.of_user(request.state.user)
        if not scope.restricted:
            return {"restricted": False, "visible": None}
        with db.session() as s:
            visible = s.scalar(select(func.count()).select_from(Photo).where(*scope.where(s))) or 0
        return {"restricted": True, "visible": visible}

    return r
