"""Comptes, dans la base commune : `Accounts` (tout le serveur, connexion et sessions) et `AuthService` (ceux d'une
instance et leur gestion, repris de homelab-manager : `auth.ts`). Mots de passe et sessions : `sessions.py`.

`AuthService` est lié à une instance : il ne voit, ne crée et ne reconnaît une session que pour ses comptes. Un compte
d'une autre instance y est refusé comme un compte inconnu.
Le premier compte d'une instance (son propriétaire) est créé par la console, pas ici.
"""

from __future__ import annotations

import re
from collections.abc import Callable

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from ..db import Database
from ..db.core import AuthSession, User, UserProfile
from .passwords import hash_password, temporary_password
from .sessions import AuthError, SessionService, utcnow

__all__ = ["Accounts", "AuthError", "AuthService", "utcnow"]

_EMAIL = re.compile(r"^[^@\s]{1,64}@[^@\s]+\.[^@\s]+$")


class Accounts(SessionService):
    """Les comptes de toutes les instances, pour la connexion et les sessions seulement (application frontale,
    homelab#459) : un identifiant est unique sur le serveur, il suffit à trouver l'instance."""

    Account = User
    Session = AuthSession


class AuthService(Accounts):
    def __init__(self, db: Database, instance: str, *, forget: Callable[[int], None] | None = None, **options):
        super().__init__(db, **options)
        self.instance = instance
        # Appelé après la suppression d'un compte : nettoie ce qui le désigne dans la base de l'instance.
        self.forget = forget

    def _scope(self) -> list:
        return [User.instance_id == self.instance]

    # --- comptes -------------------------------------------------------------------------------------------

    def list_users(self) -> list[User]:
        with self.db.session() as s:
            return list(s.scalars(select(User).where(User.instance_id == self.instance).order_by(User.username)))

    def users(self, ids: list[int] | set[int]) -> list[User]:
        """Les comptes de l'instance parmi `ids` (les autres sont ignorés)."""
        if not ids:
            return []
        with self.db.session() as s:
            return list(
                s.scalars(
                    select(User).where(User.id.in_(sorted(ids)), User.instance_id == self.instance).order_by(User.id)
                )
            )

    @staticmethod
    def _clean_email(email: str | None) -> str | None:
        value = (email or "").strip().lower()
        if not value:
            return None
        if len(value) > 254 or not _EMAIL.match(value):
            raise AuthError("invalid_email", 422)
        return value

    @staticmethod
    def _profile(profile: str) -> UserProfile:
        try:
            return UserProfile(profile)
        except ValueError:
            raise AuthError("invalid_profile", 422) from None

    def create_user(self, username: str, name: str | None, profile: str, email: str | None = None) -> tuple[User, str]:
        """Crée un compte avec un mot de passe temporaire, affiché une seule fois, à remplacer à la connexion."""
        username, prof, email = self._clean_username(username), self._profile(profile), self._clean_email(email)
        password = temporary_password()
        user = User(
            username=username,
            email=email,
            name=(name or "").strip() or None,
            instance_id=self.instance,
            profile=prof,
            password_hash=hash_password(password),
            must_change_password=True,
        )
        with self.db.session() as s:
            if s.scalar(select(User.id).where(User.username == username)) is not None:
                raise AuthError("username_taken", 409)
            if email and s.scalar(select(User.id).where(User.email == email)) is not None:
                raise AuthError("email_taken", 409)
            s.add(user)
            try:
                s.flush()
            except IntegrityError:
                raise AuthError("username_taken", 409) from None
        return user, password

    def _admins(self, s) -> int:
        return (
            s.scalar(
                select(func.count())
                .select_from(User)
                .where(User.instance_id == self.instance, User.profile == UserProfile.ADMIN)
            )
            or 0
        )

    def update_user(self, user_id: int, *, name=None, username=None, profile=None, email=None, acting: User) -> User:
        with self.db.session() as s:
            user = self._mine(s, user_id)
            if name is not None:
                user.name = name.strip() or None
            if username is not None:
                user.username = self._clean_username(username)
            if email is not None:
                user.email = self._clean_email(email)
            if profile is not None:
                new = self._profile(profile)
                if new is not user.profile:
                    if user.profile is UserProfile.ADMIN and self._admins(s) <= 1:
                        raise AuthError("last_admin", 409)
                    user.profile = new
                    # changer de profil déconnecte : les droits d'une session ouverte ne doivent pas survivre
                    s.query(AuthSession).filter(AuthSession.user_id == user.id).delete()
            try:
                s.flush()
            except IntegrityError as e:
                raise AuthError("email_taken" if "email" in str(e.orig) else "username_taken", 409) from None
            return user

    def delete_user(self, user_id: int, *, acting: User) -> None:
        with self.db.session() as s:
            user = self._mine(s, user_id)
            if user.id == acting.id:
                raise AuthError("cannot_delete_self", 409)
            if user.profile is UserProfile.ADMIN and self._admins(s) <= 1:
                raise AuthError("last_admin", 409)
            s.delete(user)
        if self.forget:
            self.forget(user_id)
