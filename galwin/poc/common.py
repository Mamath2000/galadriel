"""Éléments communs aux scripts du POC GalWin (homelab#505) : emplacements et recherche des outils externes."""

from __future__ import annotations

import os
import shutil
import socket
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent


def find_root() -> Path:
    """Racine du dépôt (ou du zip du POC) : le premier dossier parent qui contient `backend/pyproject.toml`."""
    for p in [HERE, *HERE.parents]:
        if (p / "backend" / "pyproject.toml").is_file():
            return p
    raise SystemExit("Racine introuvable : backend/pyproject.toml absent au-dessus de " + str(HERE))


ROOT = find_root()
BACKEND = ROOT / "backend"
TOOLS = ROOT / "tools"
IS_WIN = sys.platform == "win32"


def static_dir() -> Path | None:
    """Front construit : `frontend/dist` (dépôt) ou `frontend-dist` (zip du POC)."""
    for p in (ROOT / "frontend" / "dist", ROOT / "frontend-dist"):
        if (p / "index.html").is_file():
            return p
    return None


def default_data() -> Path:
    if IS_WIN:
        return Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "GalWin" / "data"
    return Path.home() / ".local" / "share" / "galwin" / "data"


def find_exiftool() -> str | None:
    cands = [
        os.environ.get("GALWIN_EXIFTOOL", ""),
        str(TOOLS / "exiftool" / "exiftool.exe"),
        str(TOOLS / "exiftool" / "exiftool"),
    ]
    for c in cands:
        if c and Path(c).is_file():
            return c
    return shutil.which("exiftool")


def find_syncthing() -> str | None:
    cands = [
        os.environ.get("GALWIN_SYNCTHING", ""),
        str(TOOLS / "syncthing" / "syncthing.exe"),
        str(TOOLS / "syncthing" / "syncthing"),
    ]
    for c in cands:
        if c and Path(c).is_file():
            return c
    return shutil.which("syncthing")


def env_with_tools(extra: dict[str, str] | None = None) -> dict[str, str]:
    """Environnement des processus lancés : le backend appelle `exiftool` par son nom, il doit être dans le PATH."""
    env = dict(os.environ)
    ex = find_exiftool()
    if ex:
        env["PATH"] = str(Path(ex).parent) + os.pathsep + env.get("PATH", "")
    env["PYTHONUTF8"] = "1"
    env.update(extra or {})
    return env


def free_port(start: int = 0) -> int:
    """Premier port libre à partir de `start` (0 : n'importe lequel)."""
    for port in range(start, start + 50) if start else [0]:
        with socket.socket() as s:
            try:
                s.bind(("127.0.0.1", port))
            except OSError:
                continue
            return s.getsockname()[1]
    raise SystemExit(f"Aucun port libre à partir de {start}")
