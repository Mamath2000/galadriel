"""Ligne de commande : `python -m app.auth superadmin` émet un nouveau mot de passe à usage unique pour le compte
`superadmin` (premier démarrage perdu ou expiré, récupération). Dans le conteneur :
`docker compose exec galadriel python -m app.auth superadmin`."""

from __future__ import annotations

import argparse
import sys

from ..config import Settings
from ..db import Database
from .service import AuthService


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m app.auth")
    sub = parser.add_subparsers(dest="cmd", required=True)
    sup = sub.add_parser("superadmin", help="émet un mot de passe à usage unique pour le compte superadmin")
    sup.add_argument("--minutes", type=int, default=15, help="durée de validité (défaut : 15)")
    args = parser.parse_args(argv)
    db = Database(Settings.from_env().database_url)
    db.upgrade()
    auth = AuthService(db)
    password = auth.issue_superadmin_password(args.minutes)
    AuthService._banner(
        sys.stdout,
        "mot de passe à usage unique",
        password,
        f"Usage unique, valable {args.minutes} min : connexion superadmin, puis Administration › Comptes.",
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
