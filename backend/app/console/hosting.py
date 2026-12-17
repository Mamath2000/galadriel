"""Ce que la console fait des instances : les créer avec leur propriétaire, les renommer, voir leur occupation.

Des tailles et des nombres, jamais les photos : ni nom de fichier, ni dossier, ni image ne sortent d'ici. Chaque action
est inscrite au journal de la console (`console_event`).
"""

from __future__ import annotations

import logging
import os
import shutil
import threading
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path

from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError

from ..auth.service import AuthError, AuthService
from ..auth.sessions import utcnow
from ..config import Settings
from ..db import Database, sqlite_url
from ..db.core import ConsoleEvent, InstanceRecord, User, UserProfile
from ..db.models import Photo
from ..instance import InstancePaths, inbox_root
from ..mail.sender import Mailer
from ..registry import Registry

log = logging.getLogger("galadriel.console")


def tree_size(root: Path) -> int:
    """Octets occupés par un dossier. Les liens symboliques ne sont pas suivis ; un fichier disparu entre-temps est
    ignoré."""
    total, stack = 0, [str(root)]
    while stack:
        try:
            with os.scandir(stack.pop()) as entries:
                for e in entries:
                    try:
                        if e.is_dir(follow_symlinks=False):
                            stack.append(e.path)
                        else:
                            total += e.stat(follow_symlinks=False).st_size
                    except OSError:
                        continue
        except OSError:
            continue
    return total


def photo_count(paths: InstancePaths) -> int | None:
    """Photos indexées d'une instance ; None si sa base est absente ou illisible (jamais créée ni migrée d'ici)."""
    if not paths.database.is_file():
        return None
    db = Database(sqlite_url(paths.database), "instance")
    try:
        with db.session() as s:
            return s.scalar(select(func.count()).select_from(Photo)) or 0
    except SQLAlchemyError:
        log.warning("base illisible : %s", paths.database, exc_info=True)
        return None
    finally:
        db.dispose()


@dataclass(frozen=True)
class Measure:
    size: int
    at: datetime


class Usage:
    """Occupation des instances, mesurée en tâche de fond : parcourir des dizaines de milliers de fichiers prend des
    secondes, une page de la console ne les attend pas. Une mesure sert `ttl` avant d'être refaite."""

    def __init__(self, path_of: Callable[[str], list[Path]], ttl: timedelta = timedelta(minutes=10)):
        self.path_of, self.ttl = path_of, ttl
        self._measures: dict[str, Measure] = {}
        self._lock = threading.Lock()
        self._thread: threading.Thread | None = None

    @property
    def running(self) -> bool:
        thread = self._thread
        return thread is not None and thread.is_alive()

    def get(self, ids: list[str]) -> dict[str, Measure]:
        """Les mesures connues, même anciennes ; relance une mesure pour celles qui manquent ou ont expiré."""
        with self._lock:
            known = {i: self._measures[i] for i in ids if i in self._measures}
            limit = utcnow() - self.ttl
            stale = [i for i in ids if i not in known or known[i].at < limit]
            if stale and not self.running:
                self._thread = threading.Thread(target=self._measure, args=(stale,), name="console-usage", daemon=True)
                self._thread.start()
            return known

    def _measure(self, ids: list[str]) -> None:
        for i in ids:
            measure = Measure(sum(tree_size(p) for p in self.path_of(i)), utcnow())
            with self._lock:
                self._measures[i] = measure

    def wait(self, timeout: float = 10) -> None:
        """Attend la fin de la mesure en cours (tests)."""
        if self._thread is not None:
            self._thread.join(timeout)


class Hosting:
    def __init__(self, core: Database, settings: Settings, mailer: Mailer | None = None):
        self.core = core
        self.mailer = mailer  # réveillé après un dépôt ; None en ligne de commande, la console web enverra
        self.data = settings.data
        self.registry = Registry(core, settings.instances)
        self.usage = Usage(lambda i: [settings.instances / i, inbox_root(settings.instances) / i])

    def record(self, by: str | None, kind: str, instance_id: str | None, summary: str) -> None:
        """Inscrit une action au journal ; `by` vide = ligne de commande."""
        with self.core.session() as s:
            s.add(ConsoleEvent(at=utcnow(), manager=by, kind=kind, instance_id=instance_id, summary=summary[:500]))

    def journal(self, limit: int = 200) -> list[ConsoleEvent]:
        with self.core.session() as s:
            return list(s.scalars(select(ConsoleEvent).order_by(ConsoleEvent.id.desc()).limit(limit)))

    def create_instance(
        self,
        instance_id: str,
        name: str | None,
        *,
        owner: str,
        owner_name: str | None = None,
        email: str | None = None,
        by: str | None = None,
        invite: bool = False,
    ) -> tuple[InstanceRecord, User, str | None]:
        """Crée une instance et son propriétaire ; renvoie aussi son mot de passe temporaire, montré une seule fois, ou
        None s'il est invité par e-mail (`AuthService.create_user`)."""
        auth = AuthService(self.core, instance_id)
        # Compte vérifié avant de créer quoi que ce soit : pas d'instance sans propriétaire.
        username, address = auth._clean_username(owner), auth._clean_email(email)
        with self.core.session() as s:
            if s.scalar(select(User.id).where(User.username == username)) is not None:
                raise AuthError("username_taken", 409)
            if address and s.scalar(select(User.id).where(User.email == address)) is not None:
                raise AuthError("email_taken", 409)
        record = self.registry.create(instance_id, name)
        user, password = auth.create_user(username, owner_name, UserProfile.OWNER.value, address, invite=invite)
        how = " invité par e-mail" if password is None else ""
        self.record(
            by, "instance_created", record.id, f"Instance « {record.name} » créée, propriétaire {username}{how}"
        )
        self._wake()
        return record, user, password

    def rename(self, instance_id: str, name: str, *, by: str | None = None) -> InstanceRecord:
        before = self.registry.get(instance_id)
        record = self.registry.rename(instance_id, name)
        if before is not None and before.name != record.name:
            self.record(by, "instance_renamed", record.id, f"« {before.name} » renommée « {record.name} »")
        return record

    def _wake(self) -> None:
        if self.mailer is not None:
            self.mailer.wake()

    def _owner(self, instance_id: str, user_id: int) -> User:
        """Un propriétaire de l'instance. Les autres comptes sont l'affaire du propriétaire."""
        user = AuthService(self.core, instance_id).get_user(user_id)
        if user.profile is not UserProfile.OWNER:
            raise AuthError("user_not_found", 404)
        return user

    def reset_owner(self, instance_id: str, user_id: int, *, by: str | None = None) -> tuple[User, str]:
        """Nouveau mot de passe temporaire pour un propriétaire."""
        user = self._owner(instance_id, user_id)
        return user, self.reset_account(user, by=by)

    def send_owner_link(self, instance_id: str, user_id: int, *, by: str | None = None) -> User:
        """Envoie à un propriétaire un lien pour choisir son mot de passe, ou une nouvelle invitation."""
        user = AuthService(self.core, instance_id).send_link(self._owner(instance_id, user_id).id)
        what = "Lien de mot de passe envoyé" if user.password_hash else "Nouvelle invitation envoyée"
        self.record(by, "link_sent", instance_id, f"{what} à {user.username}")
        self._wake()
        return user

    def reset_account(self, user: User, *, by: str | None = None) -> str:
        password = AuthService(self.core, user.instance_id).reset_password(user.id)
        self.record(by, "password_reset", user.instance_id, f"Mot de passe de {user.username} réinitialisé")
        return password

    def overview(self) -> dict:
        """Les instances, leurs propriétaires et leur occupation, et l'espace du disque qui les porte."""
        records = self.registry.list()
        with self.core.session() as s:
            accounts = dict(s.execute(select(User.instance_id, func.count()).group_by(User.instance_id)).all())
            owners: dict[str, list[User]] = {}
            for u in s.scalars(select(User).where(User.profile == UserProfile.OWNER).order_by(User.id)):
                owners.setdefault(u.instance_id, []).append(u)
        measures = self.usage.get([r.id for r in records])
        disk = shutil.disk_usage(self.data)
        return {
            "instances": [
                {
                    "id": r.id,
                    "name": r.name,
                    "created_at": r.created_at,
                    "owners": [owner_dto(u) for u in owners.get(r.id, [])],
                    "accounts": accounts.get(r.id, 0),
                    "photos": photo_count(self.registry.paths(r.id)),
                    "size": measures[r.id].size if r.id in measures else None,
                    "measured_at": measures[r.id].at if r.id in measures else None,
                }
                for r in records
            ],
            "disk": {"total": disk.total, "free": disk.free},
            # une mesure finie depuis la lecture ci-dessus compte aussi : l'interface doit revenir la chercher
            "measuring": self.usage.running or len(measures) < len(records),
        }


def owner_dto(user: User) -> dict:
    return {
        "id": user.id,
        "username": user.username,
        "name": user.name,
        "email": user.email,
        "must_change_password": bool(user.must_change_password),
        "activated": user.password_hash is not None,  # faux : invité, n'a pas encore choisi son mot de passe
        "last_login_at": user.last_login_at,
    }
