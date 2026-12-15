"""Console en ligne de commande : `python -m app.console <commande>` (dans le conteneur : `docker compose exec …`).

- `create-manager <identifiant>` : un gestionnaire, qui se connecte à la console web ;
- `reset-manager <identifiant>` : nouveau mot de passe temporaire d'un gestionnaire, sessions fermées ;
- `create-instance <id> --owner <compte>` : inscrit l'instance, crée son arborescence, sa base et son propriétaire ;
- `list` : les instances du registre et leurs comptes ;
- `reset-password <compte>` : nouveau mot de passe temporaire d'un compte d'instance (récupération), sessions fermées.

Les mots de passe temporaires ne s'affichent qu'une fois, ici ; ils sont à remplacer à la première connexion.
"""

from __future__ import annotations

import argparse
import sys

from sqlalchemy import func, select

from ..auth.sessions import AuthError
from ..config import Settings
from ..db.core import User
from ..registry import RegistryError, open_core
from .hosting import Hosting
from .managers import ManagerAuth


def _banner(title: str, lines: list[str]) -> None:
    bar = "=" * 64
    print("\n".join(["", bar, f"  Galadriel : {title}", *(f"  {x}" for x in lines), bar, ""]))


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="python -m app.console")
    sub = p.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("create-instance", help="crée une instance et son propriétaire")
    c.add_argument("id", help="identifiant figé : minuscules, chiffres, tirets (nom du dossier)")
    c.add_argument("--name", help="nom affiché (défaut : l'identifiant)")
    c.add_argument("--owner", required=True, help="identifiant de connexion du propriétaire")
    c.add_argument("--owner-name", help="nom du propriétaire")
    c.add_argument("--email", help="adresse e-mail du propriétaire")
    sub.add_parser("list", help="instances du registre")
    r = sub.add_parser("reset-password", help="nouveau mot de passe temporaire pour un compte")
    r.add_argument("username")
    m = sub.add_parser("create-manager", help="crée un gestionnaire de la console web")
    m.add_argument("username")
    m.add_argument("--name", help="nom du gestionnaire")
    rm = sub.add_parser("reset-manager", help="nouveau mot de passe temporaire pour un gestionnaire")
    rm.add_argument("username")
    args = p.parse_args(argv)

    settings = Settings.from_env()
    core = open_core(settings)
    hosting, managers = Hosting(core, settings), ManagerAuth(core)
    registry = hosting.registry
    try:
        match args.cmd:
            case "create-instance":
                record, user, password = hosting.create_instance(
                    args.id, args.name, owner=args.owner, owner_name=args.owner_name, email=args.email
                )
                _banner(
                    f"instance « {record.name} » créée",
                    [
                        f"Dossier :        {registry.paths(record.id).library.parent}",
                        f"Propriétaire :   {user.username}",
                        f"Mot de passe :   {password}",
                        "Temporaire, affiché une seule fois : à remplacer à la première connexion.",
                        f"Servir cette instance : GALADRIEL_INSTANCE={record.id}",
                    ],
                )
            case "list":
                with core.session() as s:
                    counts = dict(s.execute(select(User.instance_id, func.count()).group_by(User.instance_id)).all())
                for inst in registry.list():
                    print(f"{inst.id}\t{inst.name}\t{counts.get(inst.id, 0)} compte(s)\t{inst.created_at:%Y-%m-%d}")
            case "reset-password":
                with core.session() as s:
                    user = s.scalar(select(User).where(User.username == args.username.strip().lower()))
                if user is None:
                    raise AuthError("user_not_found", 404)
                password = hosting.reset_account(user)
                _banner(
                    "mot de passe temporaire",
                    [
                        f"Instance :       {user.instance_id}",
                        f"Compte :         {user.username}",
                        f"Mot de passe :   {password}",
                        "À remplacer à la connexion ; les sessions ouvertes du compte sont fermées.",
                    ],
                )
            case "create-manager" | "reset-manager":
                if args.cmd == "create-manager":
                    manager, password = managers.create(args.username, args.name)
                    hosting.record(None, "manager_created", None, f"Gestionnaire {manager.username} créé")
                else:
                    manager = managers.find(args.username)
                    password = managers.reset_password(manager.id)
                    hosting.record(
                        None, "password_reset", None, f"Mot de passe du gestionnaire {manager.username} réinitialisé"
                    )
                _banner(
                    "gestionnaire de la console",
                    [
                        f"Identifiant :    {manager.username}",
                        f"Mot de passe :   {password}",
                        "Temporaire, affiché une seule fois : à remplacer à la première connexion.",
                    ],
                )
    except (RegistryError, AuthError) as e:
        print(f"refusé : {e}", file=sys.stderr)
        return 2
    finally:
        core.dispose()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
