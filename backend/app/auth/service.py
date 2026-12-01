"""Comptes et sessions (repris de homelab-manager : `auth.ts`, `superadmin.ts`)."""

from __future__ import annotations

import hashlib
import logging
import re
import sys
from collections.abc import Callable
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from ..db import Database
from ..db.models import AuthSession, User, UserProfile
from .limits import LoginLimits, account_key
from .passwords import (
    hash_password,
    password_problem,
    random_token,
    temporary_password,
    verify_password,
)

log = logging.getLogger("galadriel.auth")

SUPERADMIN = "superadmin"
# Session du superadmin : courte, il ne sert qu'à créer les premiers comptes.
SUPERADMIN_SESSION = timedelta(minutes=15)
# Une utilisation déplace le délai d'inactivité au plus une fois par minute : une écriture, pas une par requête.
TOUCH_EVERY = timedelta(seconds=60)
_USERNAME = re.compile(r"^[a-z0-9][a-z0-9._@-]{1,63}$")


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
        *,
        idle_hours: float = 12,
        max_days: float = 7,
        now: Callable[[], datetime] = utcnow,
        limits: LoginLimits | None = None,
    ):
        self.db = db
        self.idle = timedelta(hours=idle_hours)
        self.max = timedelta(days=max_days)
        self.now = now
        self.limits = limits or LoginLimits()

    # --- comptes -------------------------------------------------------------------------------------------

    def count_accounts(self) -> int:
        """Comptes réels (hors superadmin) : 0 = premier démarrage."""
        with self.db.session() as s:
            return s.scalar(select(func.count()).select_from(User).where(User.profile != UserProfile.SUPERADMIN)) or 0

    def list_users(self) -> list[User]:
        with self.db.session() as s:
            return list(s.scalars(select(User).order_by(User.username)))

    def get_user(self, user_id: int) -> User:
        with self.db.session() as s:
            user = s.get(User, user_id)
        if user is None:
            raise AuthError("user_not_found", 404)
        return user

    @staticmethod
    def _clean_username(username: str) -> str:
        name = account_key(username)
        if not _USERNAME.match(name) or name == SUPERADMIN:
            raise AuthError("invalid_username", 422)
        return name

    @staticmethod
    def _profile(profile: str) -> UserProfile:
        try:
            value = UserProfile(profile)
        except ValueError:
            raise AuthError("invalid_profile", 422) from None
        if value is UserProfile.SUPERADMIN:
            raise AuthError("invalid_profile", 422)
        return value

    def create_user(self, username: str, name: str | None, profile: str) -> tuple[User, str]:
        """Crée un compte avec un mot de passe temporaire, affiché une seule fois, à remplacer à la connexion."""
        username, prof = self._clean_username(username), self._profile(profile)
        password = temporary_password()
        user = User(
            username=username,
            name=(name or "").strip() or None,
            profile=prof,
            password_hash=hash_password(password),
            must_change_password=True,
        )
        try:
            with self.db.session() as s:
                s.add(user)
        except IntegrityError:
            raise AuthError("username_taken", 409) from None
        return user, password

    def _admins(self, s) -> int:
        return s.scalar(select(func.count()).select_from(User).where(User.profile == UserProfile.ADMIN)) or 0

    def update_user(self, user_id: int, *, name=None, username=None, profile=None, acting: User) -> User:
        with self.db.session() as s:
            user = s.get(User, user_id)
            if user is None or user.profile is UserProfile.SUPERADMIN:
                raise AuthError("user_not_found", 404)
            if name is not None:
                user.name = name.strip() or None
            if username is not None:
                user.username = self._clean_username(username)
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
            except IntegrityError:
                raise AuthError("username_taken", 409) from None
            return user

    def delete_user(self, user_id: int, *, acting: User) -> None:
        with self.db.session() as s:
            user = s.get(User, user_id)
            if user is None or user.profile is UserProfile.SUPERADMIN:
                raise AuthError("user_not_found", 404)
            if user.id == acting.id:
                raise AuthError("cannot_delete_self", 409)
            if user.profile is UserProfile.ADMIN and self._admins(s) <= 1:
                raise AuthError("last_admin", 409)
            s.delete(user)

    def reset_password(self, user_id: int) -> str:
        """Nouveau mot de passe temporaire ; ferme les sessions ouvertes du compte."""
        password = temporary_password()
        with self.db.session() as s:
            user = s.get(User, user_id)
            if user is None or user.profile is UserProfile.SUPERADMIN:
                raise AuthError("user_not_found", 404)
            user.password_hash = hash_password(password)
            user.must_change_password = True
            s.query(AuthSession).filter(AuthSession.user_id == user.id).delete()
        return password

    def change_password(self, user: User, current: str | None, new: str, keep_session: str | None) -> None:
        if user.profile is UserProfile.SUPERADMIN:
            raise AuthError("forbidden", 403)
        # avec un mot de passe temporaire, l'utilisateur vient de s'authentifier avec : pas besoin de le retaper
        if not user.must_change_password and not verify_password(current or "", user.password_hash):
            raise AuthError("invalid_credentials", 403)
        problem = password_problem(new, user.username)
        if problem:
            raise AuthError(problem, 422)
        with self.db.session() as s:
            row = s.get(User, user.id)
            row.password_hash = hash_password(new)
            row.must_change_password = False
            # changer son mot de passe ferme ses autres sessions
            q = s.query(AuthSession).filter(AuthSession.user_id == user.id)
            if keep_session:
                q = q.filter(AuthSession.id != keep_session)
            q.delete()
        # un compte a dépassé son mot de passe temporaire : celui du premier démarrage a fait son travail
        if user.must_change_password:
            self.consume_superadmin_password()

    # --- superadmin ----------------------------------------------------------------------------------------

    def issue_superadmin_password(self, validity_minutes: float) -> str:
        """Mot de passe à usage unique du compte intégré `superadmin`, qui ne gère que les comptes. Un nouveau
        remplace le précédent et ferme une session superadmin en cours."""
        password = random_token(12)
        with self.db.session() as s:
            admin = s.scalar(select(User).where(User.username == SUPERADMIN))
            if admin is not None and admin.profile is not UserProfile.SUPERADMIN:
                raise RuntimeError(f'un compte ordinaire s\'appelle "{SUPERADMIN}"')
            if admin is None:
                admin = User(username=SUPERADMIN, profile=UserProfile.SUPERADMIN)
                s.add(admin)
                s.flush()
            admin.password_hash = hash_password(password)
            admin.password_expires_at = self.now() + timedelta(minutes=validity_minutes)
            s.query(AuthSession).filter(AuthSession.user_id == admin.id).delete()
        return password

    def consume_superadmin_password(self) -> None:
        with self.db.session() as s:
            admin = s.scalar(select(User).where(User.profile == UserProfile.SUPERADMIN))
            if admin is None:
                return
            admin.password_hash = None
            admin.password_expires_at = None
            s.query(AuthSession).filter(AuthSession.user_id == admin.id).delete()

    def bootstrap_superadmin(self, reset: bool = False, out=None) -> None:
        """Premier démarrage (aucun compte) ou récupération : écrit un mot de passe à usage unique, en clair, dans les
        journaux (lisible avec `docker compose logs`). Un mot de passe émis et non expiré survit aux redémarrages."""
        out = out or sys.stdout
        if reset:
            password = self.issue_superadmin_password(15)
            self._banner(
                out,
                "réinitialisation demandée",
                password,
                "Usage unique, valable 15 min : désactiver ensuite GALADRIEL_RESET_SUPERADMIN.",
            )
            return
        if self.count_accounts() > 0:
            return
        with self.db.session() as s:
            admin = s.scalar(select(User).where(User.profile == UserProfile.SUPERADMIN))
            active = bool(
                admin and admin.password_hash and admin.password_expires_at and admin.password_expires_at > self.now()
            )
        if active:
            self._banner(
                out,
                "aucun compte, le mot de passe du premier démarrage est toujours valable",
                None,
                "Il n'est affiché qu'une fois ; perdu : python -m app.auth superadmin (dans le conteneur).",
            )
            return
        password = self.issue_superadmin_password(24 * 60)
        self._banner(
            out,
            "premier démarrage, aucun compte",
            password,
            "Usage unique, valable 24 h : créer ensuite les comptes depuis Administration › Comptes.\n"
            "  (perdu : python -m app.auth superadmin dans le conteneur ; expiré : redémarrer)",
        )

    @staticmethod
    def _banner(out, title: str, password: str | None, note: str) -> None:
        bar = "=" * 64
        lines = ["", bar, f"  Galadriel : {title}"]
        if password:
            lines += [f"  Connexion :      {SUPERADMIN}", f"  Mot de passe :   {password}"]
        lines += [f"  {note}", bar, ""]
        out.write("\n".join(lines) + "\n")
        out.flush()

    # --- sessions ------------------------------------------------------------------------------------------

    def open_session(self, user: User, ip: str | None, user_agent: str | None) -> str:
        token = random_token()
        now = self.now()
        ends = now + (SUPERADMIN_SESSION if user.profile is UserProfile.SUPERADMIN else self.max)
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
            if user is None:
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
            user = s.scalar(select(User).where(User.username == account))
        # scrypt s'exécute que le compte existe, ait un mot de passe ou soit un superadmin expiré : même coût
        # (homelab#292)
        usable = (
            user is not None
            and bool(user.password_hash)
            and bool(password)
            and not (
                user.profile is UserProfile.SUPERADMIN
                and not (user.password_expires_at and user.password_expires_at > self.now())
            )
        )
        ok = verify_password(password, user.password_hash if usable else None)
        if not (usable and ok):
            self.limits.failed(account, ip)
            log.warning("connexion refusée : compte %r depuis %s", account, ip)
            raise AuthError("invalid_credentials", 401)
        self.limits.succeeded(account, ip)
        with self.db.session() as s:
            s.get(User, user.id).last_login_at = self.now()
        return user, self.open_session(user, ip, user_agent)
