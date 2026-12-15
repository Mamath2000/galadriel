"""Commandes de la base : `python -m app.db <commande>` (voir `make help`, cibles db-*)."""

from __future__ import annotations

import argparse
import json
import sys
import tempfile
from datetime import datetime
from pathlib import Path

from ..config import Settings
from ..instance import InstancePaths
from . import Database, backup


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="python -m app.db")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("upgrade", help="applique les migrations (fait aussi au démarrage de l'API)")
    sub.add_parser("check", help="vérifie que les modèles et les migrations concordent")
    r = sub.add_parser("revision", help="génère une migration à partir des modèles")
    r.add_argument("-m", "--message", required=True)
    sub.add_parser("reset", help="vide la base et la recrée (développement : schéma non publié)")
    e = sub.add_parser("export", help="exporte albums et favoris en JSON")
    e.add_argument("file", nargs="?", type=Path)
    i = sub.add_parser("import", help="réimporte albums et favoris depuis un JSON")
    i.add_argument("file", type=Path)
    sub.add_parser("rebuild", help="sauvegarde, vide, recrée, rescanne et réimporte")
    args = p.parse_args(argv)

    settings = Settings.from_env()
    db = Database(settings.database_url)
    paths = InstancePaths.from_settings(settings)
    backups = paths.backups
    try:
        match args.cmd:
            case "upgrade":
                db.upgrade()
            case "check":
                # Modèles contre fichiers de migration, sur une base jetable : la base réelle n'est pas touchée.
                with tempfile.TemporaryDirectory() as tmp:
                    scratch = Database(f"sqlite:///{Path(tmp) / 'check.db'}")
                    scratch.upgrade()
                    scratch.check()
                    scratch.dispose()
                print("modèles et migrations concordent")
            case "revision":
                db.revision(args.message)
            case "reset":
                db.reset()
            case "export":
                out = args.file or backups / f"backup-{datetime.now():%Y%m%d-%H%M%S}.json"
                print(backup.export_file(db, out))
            case "import":
                print(json.dumps(backup.import_file(db, args.file)))
            case "rebuild":
                from ..library import Scanner

                def scan(d: Database) -> dict:
                    return Scanner(d, paths.library, paths.thumbs).scan().as_dict()

                result = backup.rebuild(db, backups, scan=scan)
                # Lieux GeoNames : données de référence, réimportées depuis le cache (même choix de pays).
                from ..geo import geonames

                geo = geonames.reload_last(db, settings.data / "geonames")
                result["geonames"] = geo.as_dict() if geo else None
                print(json.dumps(result, ensure_ascii=False))
    finally:
        db.dispose()
    return 0


if __name__ == "__main__":
    sys.exit(main())
