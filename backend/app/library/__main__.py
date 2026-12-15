"""Commandes de la bibliothèque : `python -m app.library scan` (voir `make scan`)."""

from __future__ import annotations

import argparse
import json
import logging
import sys

from ..config import Settings
from ..db import Database
from ..instance import InstancePaths
from . import Scanner, ScanStats


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="python -m app.library")
    sub = p.add_subparsers(dest="cmd", required=True)
    sc = sub.add_parser("scan", help="indexe la bibliothèque (incrémental, reprenable)")
    sc.add_argument("--no-thumbs", action="store_true", help="ne prépare pas les miniatures")
    args = p.parse_args(argv)
    logging.basicConfig(level=logging.WARNING, format="%(levelname)s %(message)s")

    settings = Settings.from_env()
    db = Database(settings.database_url)
    try:
        db.upgrade()

        def progress(st: ScanStats) -> None:
            print(
                f"\r{st.seen} vus · {st.added} ajoutés · {st.updated} mis à jour · {st.thumbs} miniatures"
                f" · {st.current or ''}"[:150].ljust(150),
                end="",
                file=sys.stderr,
                flush=True,
            )

        paths = InstancePaths.from_settings(settings)
        scanner = Scanner(db, paths.library, paths.thumbs, make_thumbs=not args.no_thumbs)
        stats = scanner.scan(progress=progress if sys.stderr.isatty() else None)
        print(file=sys.stderr)
        print(json.dumps(stats.as_dict(), ensure_ascii=False, indent=1))
        return 0 if stats.complete else 1
    finally:
        db.dispose()


if __name__ == "__main__":
    sys.exit(main())
