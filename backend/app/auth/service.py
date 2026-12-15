"""Comptes et sessions d'une instance (repris de homelab-manager : `auth.ts`), dans la base commune.

Le service est lié à l'instance servie : il ne voit, ne crée et n'ouvre de session que pour les comptes de cette
instance. Un compte d'une autre instance qui tente de se connecter ici reçoit le même refus qu'un compte inconnu.
Le premier compte d'une instance (son propriétaire) est créé par la console, pas ici.
"""

from __future__ import annotations

import hashlib
import logging
import re
from collections.abc import Callable
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from ..db import Database
from ..db.core import AuthSession, User, UserProfile
from .limits import LoginLimits, account_key
from .passwords import (
    hash_password,
    password_problem,
    random_token,
    temporary_password,
    verify_password,
)

log = logging.getLogger("galadriel.auth")

# Une utilisation déplace le délai d'inactivité au plus une fois par minute : une écriture, pas une par requête.
TOUCH_EVERY = timedelta(seconds=60)
_USERNAME = re.compile(r"^[a-z0-9][a-z0-9._@-]{1,63}$")
_EMAIL = re.compile(r"^[^@\s]{1,64}@[^@\s]+\.[^@\s]+$")


class AuthError(Exception):
    """Erreur d'authentification ou de gestion des comptes : `code` est lisible par l'interface."""

    def __init__(self, code: str, status: int = 400, retry_after: int | None = None):
        super().__init__(code)
        self.code, self.status, self.retry_after = code, status, retry_after


def utcnow() -> datetime:
    """Date naïve en UTC, comme celles stockées en base."""
    return datetime.now(UTC).replace(tzinfo=None)


def _sha256(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


class AuthService:
    def __init__(
        self,
        db: Database,
        instance: str,
        *,
        forget: Callable[[int], None] | None = None,
        idle_hours: float = 12,
        max_days: float = 7,
        now: Callable[[], datetime] = utcnow,
        limits: LoginLimits | None = None,
    ):
        self.db = db  # base commune
        self.instance = instance
        # Appelé après la suppression d'un compte : nettoie ce qui le désigne dans la base de l'instance.
        self.forget = forget
        self.idle = timedelta(hours=idle_hours)
        self.max = timedelta(days=max_days)
        self.now = now
        self.limits = limits or LoginLimits()

    # --- comptes -------------------------------------------------------------------------------------------

    def _mine(self, s, user_id: int) -> User:
        user = s.get(User, user_id)
        if user is None or user.instance_id != self.instance:
            raise AuthError("user_not_found", 404)
        return user

    def count_accounts(self) -> int:
        """Comptes de l'instance : 0 = instance créée sans propriétaire."""
        with self.db.session() as s:
            return s.scalar(select(func.count()).select_from(User).where(User.instance_id == self.instance)) or 0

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

    def get_user(self, user_id: int) -> User:
        with self.db.session() as s:
            return self._mine(s, user_id)

    @staticmethod
    def _clean_username(username: str) -> str:
        name = account_key(username)
        if not _USERNAME.match(name):
            raise AuthError("invalid_username", 422)
        return name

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

    def reset_password(self, user_id: int) -> str:
        """Nouveau mot de passe temporaire ; ferme les sessions ouvertes du compte."""
        password = temporary_password()
        with self.db.session() as s:
            user = self._mine(s, user_id)
            user.password_hash = hash_password(password)
            user.must_change_password = True
            s.query(AuthSession).filter(AuthSession.user_id == user.id).delete()
        return password

    def change_password(self, user: User, current: str | None, new: str, keep_session: str | None) -> None:
        # avec un mot de passe temporaire, l'utilisateur vient de s'authentifier avec : pas besoin de le retaper
        if not user.must_change_password and not verify_password(current or "", user.password_hash):
            raise AuthError("invalid_credentials", 403)
        problem = password_problem(new, user.username)
        if problem:
            raise AuthError(problem, 422)
        with self.db.session() as s:
            row = self._mine(s, user.id)
            row.password_hash = hash_password(new)
            row.must_change_password = False
            # changer son mot de passe ferme ses autres sessions
            q = s.query(AuthSession).filter(AuthSession.user_id == user.id)
            if keep_session:
                q = q.filter(AuthSession.id != keep_session)
            q.delete()

    # --- sessions ------------------------------------------------------------------------------------------

    def open_session(self, user: User, ip: str | None, user_agent: str | None) -> str:
        token = random_token()
        now = self.now()
        ends = now + self.max
        with self.db.session() as s:
            s.add(
                AuthSession(
                    id=_sha256(token),
                    user_id=user.id,
                    created_at=now,
                    last_seen_at=now,
                    ends_at=ends,
                    expires_at=min(ends, now + self.idle),
                    ip=(ip or "")[:64] or None,
                    user_agent=(user_agent or "")[:256] or None,
                )
            )
        return token

    def session_ends(self, token: str) -> datetime | None:
        with self.db.session() as s:
            row = s.get(AuthSession, _sha256(token))
            return row.ends_at if row else None

    def session_user(
        self, token: str | None, *, ip: str | None = None, user_agent: str | None = None, background: bool = False
    ) -> tuple[User, str] | None:
        """Compte et identifiant de la session du jeton, ou None. Une utilisation (pas un rafraîchissement de fond
        de l'interface) repousse le délai d'inactivité."""
        if not token:
            return None
        sid, now = _sha256(token), self.now()
        with self.db.session() as s:
            row = s.get(AuthSession, sid)
            if row is None or row.expires_at <= now:
                return None
            user = s.get(User, row.user_id)
            if user is None or user.instance_id != self.instance:
                return None
            if not background and now - row.last_seen_at >= TOUCH_EVERY:
                row.last_seen_at = now
                row.expires_at = min(row.ends_at, now + self.idle)
                row.ip = (ip or row.ip or "")[:64] or None
                row.user_agent = (user_agent or row.user_agent or "")[:256] or None
            return user, sid

    def close_session(self, token: str | None) -> None:
        if not token:
            return
        with self.db.session() as s:
            s.query(AuthSession).filter(AuthSession.id == _sha256(token)).delete()

    def list_sessions(self, user_id: int) -> list[AuthSession]:
        with self.db.session() as s:
            return list(
                s.scalars(
                    select(AuthSession)
                    .where(AuthSession.user_id == user_id, AuthSession.expires_at > self.now())
                    .order_by(AuthSession.last_seen_at.desc())
                )
            )

    def delete_session(self, user_id: int, session_id: str) -> bool:
        """Ferme une session du compte (jamais celle d'un autre)."""
        with self.db.session() as s:
            return bool(
                s.query(AuthSession).filter(AuthSession.id == session_id, AuthSession.user_id == user_id).delete()
            )

    def purge_expired(self) -> int:
        with self.db.session() as s:
            return s.query(AuthSession).filter(AuthSession.expires_at <= self.now()).delete()

    # --- connexion -----------------------------------------------------------------------------------------

    def login(self, username: str, password: str, ip: str, user_agent: str | None) -> tuple[User, str]:
        account = account_key(username)
        wait = self.limits.wait(account, ip)
        if wait:
            raise AuthError("too_many_attempts", 429, retry_after=max(1, int(wait + 0.999)))
        with self.db.session() as s:
            # un compte d'une autre instance n'existe pas ici
            user = s.scalar(select(User).where(User.username == account, User.instance_id == self.instance))
        # scrypt s'exécute que le compte existe ou ait un mot de passe : même coût (homelab#292)
        usable = user is not None and bool(user.password_hash) and bool(password)
        ok = verify_password(password, user.password_hash if usable else None)
        if not (usable and ok):
            self.limits.failed(account, ip)
            log.warning("connexion refusée : compte %r depuis %s", account, ip)
            raise AuthError("invalid_credentials", 401)
        self.limits.succeeded(account, ip)
        with self.db.session() as s:
            s.get(User, user.id).last_login_at = self.now()
        return user, self.open_session(user, ip, user_agent)
