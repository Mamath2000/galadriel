"""Accès à la base : moteur, sessions et migrations Alembic.

Le même code tourne sur SQLite (par défaut) et PostgreSQL : seule l'URL change (`GALADRIEL_DB_URL`).
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from alembic import command
from alembic.config import Config
from alembic.util import CommandError
from sqlalchemy import Engine, MetaData, create_engine, event
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session, sessionmaker

from .models import Base

MIGRATIONS = Path(__file__).parent / "migrations"


def make_engine(url: str) -> Engine:
    u = make_url(url)
    if u.get_backend_name() == "sqlite" and u.database and u.database != ":memory:":
        Path(u.database).parent.mkdir(parents=True, exist_ok=True)
    engine = create_engine(url)
    if engine.dialect.name == "sqlite":
        # Réglages de connexion (pas des fonctions SQL) : clés étrangères appliquées, lectures pendant les écritures.
        @event.listens_for(engine, "connect")
        def _sqlite_pragmas(dbapi_conn, _record):
            cur = dbapi_conn.cursor()
            cur.execute("PRAGMA foreign_keys=ON")
            cur.execute("PRAGMA journal_mode=WAL")
            cur.execute("PRAGMA busy_timeout=5000")
            cur.close()

    return engine


def alembic_config(engine: Engine) -> Config:
    cfg = Config()
    cfg.set_main_option("script_location", str(MIGRATIONS))
    cfg.set_main_option("file_template", "%%(year)d%%(month).2d%%(day).2d_%%(rev)s_%%(slug)s")
    cfg.set_main_option("sqlalchemy.url", engine.url.render_as_string(hide_password=False).replace("%", "%%"))
    cfg.attributes["engine"] = engine
    return cfg


class Database:
    def __init__(self, url: str):
        self.engine = make_engine(url)
        self._sessions = sessionmaker(self.engine, expire_on_commit=False)

    @property
    def alembic(self) -> Config:
        return alembic_config(self.engine)

    def upgrade(self, revision: str = "head") -> None:
        try:
            command.upgrade(self.alembic, revision)
        except CommandError as e:
            if "Can't locate revision" not in str(e):
                raise
            # Migration initiale régénérée (schéma non publié) : la base locale porte une révision qui n'existe plus.
            raise RuntimeError(
                f"{e} : base créée avant la régénération de la migration initiale ; "
                "sauvegarder albums et favoris (make db-export) puis recréer la base (make db-reset)"
            ) from None

    def downgrade(self, revision: str = "base") -> None:
        command.downgrade(self.alembic, revision)

    def reset(self) -> None:
        """Supprime toutes les tables (quel que soit le schéma en place, par réflexion) puis applique les migrations.

        Tant que l'application n'est pas publiée, la migration initiale est régénérée plutôt que complétée : une base
        de développement se recrée avec `reset` (ou `rebuild` pour garder albums et favoris).
        """
        meta = MetaData()
        meta.reflect(self.engine)
        meta.drop_all(self.engine)
        self.upgrade()

    def check(self) -> None:
        """Lève une erreur si les modèles et les migrations divergent (migration manquante)."""
        command.check(self.alembic)

    def revision(self, message: str) -> None:
        command.revision(self.alembic, message=message, autogenerate=True)

    @contextmanager
    def session(self) -> Iterator[Session]:
        """Session transactionnelle : commit en sortie, rollback sur exception."""
        with self._sessions() as s, s.begin():
            yield s

    def dispose(self) -> None:
        self.engine.dispose()


__all__ = ["Base", "Database", "make_engine"]
