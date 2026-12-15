"""Schéma de la base commune (`GALADRIEL_DATA/console/core.db`, homelab#457) : ce qui concerne l'hébergement, jamais le
contenu des photos. Registre des instances, comptes et sessions, gestionnaires de la console et leur journal.

Un compte appartient à une seule instance, avec un seul rôle : pas de table de membres, l'instance et le rôle sont sur
le compte. Seule la console crée une instance ; Galadriel lit le registre et gère les comptes de son instance.

Un gestionnaire de la console (`Manager`) n'est pas un compte d'instance : autre table, autres sessions, autre cookie.
Il peut porter le même identifiant que son compte dans une instance sans que l'un ouvre l'autre.
"""

from __future__ import annotations

import enum
import re
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, String, false, func
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

from .base import enum_type, metadata

# Identifiant d'instance : nom court figé (nom de son dossier, de son espace de noms PBS, de son dossier Syncthing).
INSTANCE_ID = re.compile(r"^[a-z0-9][a-z0-9-]{0,30}[a-z0-9]$")


class CoreBase(DeclarativeBase):
    metadata = metadata()


class InstanceRecord(CoreBase):
    """Une instance du registre : une photothèque hébergée, dans `GALADRIEL_DATA/instances/<id>/`."""

    __tablename__ = "instance"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)  # figé à la création
    name: Mapped[str] = mapped_column(String(120))  # nom affiché, modifiable
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.current_timestamp())


class UserProfile(enum.StrEnum):
    """Rôle dans l'instance. Propriétaire, opérateur et lecteur viennent avec homelab#460."""

    ADMIN = "admin"
    VIEWER = "viewer"


class User(CoreBase):
    """Compte d'une instance. Ne se reconstruit pas depuis les fichiers."""

    __tablename__ = "user"
    # Jamais un identifiant réutilisé : une ligne oubliée dans une base d'instance ne passe pas à un nouveau compte.
    __table_args__ = {"sqlite_autoincrement": True}

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    # Identifiant de connexion, toujours en minuscules, unique sur le serveur (la connexion ne demande pas l'instance).
    username: Mapped[str] = mapped_column(String(64), unique=True)
    # Unique sur le serveur : une adresse déjà utilisée dans une instance ne peut pas être invitée dans une autre.
    email: Mapped[str | None] = mapped_column(String(254), unique=True)
    name: Mapped[str | None] = mapped_column(String(120))
    instance_id: Mapped[str] = mapped_column(ForeignKey("instance.id", ondelete="CASCADE"), index=True)
    profile: Mapped[UserProfile] = mapped_column(enum_type(UserProfile, "user_profile"))
    # `scrypt$N$r$p$sel$empreinte` ; vide = compte sans mot de passe (ne peut pas se connecter).
    password_hash: Mapped[str | None] = mapped_column(String(255))
    # Mot de passe temporaire : à remplacer avant tout autre usage.
    must_change_password: Mapped[bool] = mapped_column(default=False, server_default=false())
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime)

    sessions: Mapped[list[AuthSession]] = relationship(back_populates="user", passive_deletes=True)


class AuthSession(CoreBase):
    """Session d'un navigateur. L'identifiant est l'empreinte du jeton du cookie : il ne permet pas de la rejouer."""

    __tablename__ = "auth_session"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("user.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime)
    # Fin effective : la fin absolue ou le délai d'inactivité depuis la dernière utilisation, le premier des deux.
    expires_at: Mapped[datetime] = mapped_column(DateTime, index=True)
    ends_at: Mapped[datetime] = mapped_column(DateTime)
    ip: Mapped[str | None] = mapped_column(String(64))
    user_agent: Mapped[str | None] = mapped_column(String(256))

    user: Mapped[User] = relationship(back_populates="sessions")


class Manager(CoreBase):
    """Gestionnaire du serveur : se connecte à la console, jamais à une instance."""

    __tablename__ = "manager"
    __table_args__ = {"sqlite_autoincrement": True}

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    username: Mapped[str] = mapped_column(String(64), unique=True)
    name: Mapped[str | None] = mapped_column(String(120))
    password_hash: Mapped[str | None] = mapped_column(String(255))
    must_change_password: Mapped[bool] = mapped_column(default=False, server_default=false())
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime)


class ManagerSession(CoreBase):
    """Session d'un gestionnaire dans la console ; mêmes champs que `AuthSession`."""

    __tablename__ = "manager_session"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    # attribut `user_id` comme `AuthSession` : `auth/sessions.py` traite les deux tables de la même façon
    user_id: Mapped[int] = mapped_column("manager_id", ForeignKey("manager.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime)
    expires_at: Mapped[datetime] = mapped_column(DateTime, index=True)
    ends_at: Mapped[datetime] = mapped_column(DateTime)
    ip: Mapped[str | None] = mapped_column(String(64))
    user_agent: Mapped[str | None] = mapped_column(String(256))


class ConsoleEvent(CoreBase):
    """Journal de la console : qui a fait quoi sur les instances. Sans secret."""

    __tablename__ = "console_event"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    at: Mapped[datetime] = mapped_column(DateTime, index=True)  # UTC
    manager: Mapped[str | None] = mapped_column(String(64))  # vide = console en ligne de commande
    kind: Mapped[str] = mapped_column(String(32))
    # pas de clé étrangère : le journal survit à ce qu'il nomme
    instance_id: Mapped[str | None] = mapped_column(String(32))
    summary: Mapped[str] = mapped_column(String(500))
