"""Console en ligne de commande : `python -m app.console <commande>` (dans le conteneur : `docker compose exec …`).

- `create-instance <id> --owner <compte>` : inscrit l'instance, crée son arborescence, sa base et son propriétaire ;
- `list` : les instances du registre et leurs comptes ;
- `reset-password <compte>` : nouveau mot de passe temporaire (récupération), sessions fermées.

Les mots de passe temporaires ne s'affichent qu'une fois, ici ; ils sont à remplacer à la première connexion.
"""

from __future__ import annotations

import argparse
import sys

from sqlalchemy import func, select

from ..auth.service import AuthError, AuthService
from ..config import Settings
from ..db.core import User, UserProfile
from ..registry import Registry, RegistryError, open_core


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
    args = p.parse_args(argv)

    settings = Settings.from_env()
    core = open_core(settings)
    registry = Registry(core, settings.instances)
    try:
        match args.cmd:
            case "create-instance":
                auth = AuthService(core, args.id)
                # compte vérifié avant de créer quoi que ce soit : pas d'instance sans propriétaire
                auth._clean_username(args.owner)
                auth._clean_email(args.email)
                with core.session() as s:
                    if s.scalar(select(User.id).where(User.username == args.owner.strip().lower())) is not None:
                        raise AuthError("username_taken", 409)
                record = registry.create(args.id, args.name)
                user, password = auth.create_user(args.owner, args.owner_name, UserProfile.ADMIN.value, args.email)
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
                password = AuthService(core, user.instance_id).reset_password(user.id)
                _banner(
                    "mot de passe temporaire",
                    [
                        f"Instance :       {user.instance_id}",
                        f"Compte :         {user.username}",
                        f"Mot de passe :   {password}",
                        "À remplacer à la connexion ; les sessions ouvertes du compte sont fermées.",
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
