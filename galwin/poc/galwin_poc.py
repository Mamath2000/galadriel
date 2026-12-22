"""Lanceur du POC GalWin (homelab#505) : le backend Galadriel et son interface dans une fenêtre, sur ce PC.

    python galwin/poc/galwin_poc.py [--data DOSSIER] [--owner NOM] [--port N] [--syncthing] [--browser]

Au premier lancement, crée une instance « galwin » et son propriétaire : le mot de passe temporaire s'affiche
une seule fois dans cette console. Ensuite démarre le serveur sur 127.0.0.1, et ouvre une fenêtre (WebView2 via
pywebview ; le navigateur par défaut avec --browser ou si pywebview manque). Fermer la fenêtre arrête tout.
Les photos se déposent dans <data>/instances/galwin/inbox (à trier dans l'interface) ou, déjà classées, dans
<data>/instances/galwin/library/<année>/<AAAA-MM-JJ - Nom>/ puis « Analyser » (ou `python -m app.library scan`).
"""

from __future__ import annotations

import argparse
import json
import re
import signal
import subprocess
import sys
import time
import urllib.request
import uuid
import webbrowser
from pathlib import Path

from common import BACKEND, default_data, env_with_tools, find_exiftool, find_syncthing, free_port, static_dir

INSTANCE = "galwin"


def backend(args: list[str], env: dict, **kw) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, "-m", *args],
        cwd=BACKEND,
        env=env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        **kw,
    )


def ensure_instance(env: dict, owner: str) -> None:
    listing = backend(["app.console", "list"], env)
    if listing.returncode:
        raise SystemExit("Impossible de lire les instances :\n" + (listing.stderr or listing.stdout)[-800:])
    if re.search(rf"^{INSTANCE}\t", listing.stdout, re.M):
        return
    r = backend(["app.console", "create-instance", INSTANCE, "--owner", owner, "--name", "GalWin"], env)
    if r.returncode:
        raise SystemExit("Création de l'instance impossible :\n" + (r.stderr or r.stdout)[-800:])
    print(r.stdout)  # la bannière porte le mot de passe temporaire, affiché une seule fois


def start_syncthing(data: Path) -> subprocess.Popen | None:
    st = find_syncthing()
    if not st:
        print("Syncthing absent (python galwin/poc/fetch_tools.py) : lancé sans synchronisation.")
        return None
    home = data.parent / "syncthing"
    home.mkdir(parents=True, exist_ok=True)
    keyfile = home / "api-key.txt"
    key = keyfile.read_text().strip() if keyfile.exists() else uuid.uuid4().hex
    keyfile.write_text(key)
    port = free_port(18384)
    env = env_with_tools({"STGUIAPIKEY": key, "STNOUPGRADE": "1"})
    p = subprocess.Popen(
        [st, "serve", "--home", str(home), "--no-browser", "--gui-address", f"127.0.0.1:{port}"],
        env=env,
        stdout=(home / "syncthing.log").open("ab"),
        stderr=subprocess.STDOUT,
    )
    for _ in range(60):
        try:
            rq = urllib.request.Request(f"http://127.0.0.1:{port}/rest/system/status", headers={"X-API-Key": key})
            print("Syncthing prêt, appareil", json.load(urllib.request.urlopen(rq, timeout=2))["myID"])
            return p
        except OSError:
            time.sleep(0.5)
    print("Syncthing ne répond pas (voir", home / "syncthing.log", ")")
    return p


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", type=Path, default=default_data())
    ap.add_argument("--owner", default="proprietaire")
    ap.add_argument(
        "--port", type=int, default=0, help="port local du serveur (défaut : un port libre à partir de 18765)"
    )
    ap.add_argument("--syncthing", action="store_true", help="démarre aussi Syncthing (tools/syncthing)")
    ap.add_argument("--browser", action="store_true", help="navigateur par défaut au lieu de la fenêtre WebView2")
    a = ap.parse_args()
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))  # `finally` arrête alors serveur et Syncthing
    data = a.data.resolve()
    data.mkdir(parents=True, exist_ok=True)
    web = static_dir()
    if not web:
        raise SystemExit("Interface construite introuvable (frontend/dist ou frontend-dist).")
    env = env_with_tools(
        {"GALADRIEL_DATA": str(data), "GALADRIEL_STATIC": str(web), "GALADRIEL_COOKIE_SECURE": "false"}
    )
    print(f"Données : {data}\nexiftool : {find_exiftool() or 'ABSENT (python galwin/poc/fetch_tools.py)'}\n")
    ensure_instance(env, a.owner)

    port = a.port or free_port(18765)
    log = (data.parent / "galwin.log").open("ab")
    server = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "uvicorn",
            "app.main:create_app",
            "--factory",
            "--host",
            "127.0.0.1",
            "--port",
            str(port),
            "--log-level",
            "info",
        ],
        cwd=BACKEND,
        env=env,
        stdout=log,
        stderr=subprocess.STDOUT,
    )
    st = start_syncthing(data) if a.syncthing else None
    url = f"http://127.0.0.1:{port}/"
    try:
        for _ in range(120):
            if server.poll() is not None:
                raise SystemExit(f"Le serveur s'est arrêté (voir {log.name})")
            try:
                urllib.request.urlopen(url + "api/health", timeout=2)
                break
            except OSError:
                time.sleep(0.5)
        else:
            raise SystemExit("Le serveur ne répond pas")
        print(f"GalWin : {url}  (instance « {INSTANCE} »)")
        try:
            if a.browser:
                raise ImportError
            import webview

            webview.create_window("GalWin", url, width=1500, height=950)
            webview.start(storage_path=str(data.parent / "webview"), private_mode=False)  # le cookie de session survit
        except ImportError:
            print("Fenêtre non disponible (pywebview) : navigateur par défaut. Ctrl-C pour arrêter.")
            webbrowser.open(url)
            while server.poll() is None:
                time.sleep(1)
    except KeyboardInterrupt:
        pass
    finally:
        for p in (st, server):
            if p and p.poll() is None:
                p.terminate()
                try:
                    p.wait(10)
                except subprocess.TimeoutExpired:
                    p.kill()
    return 0


if __name__ == "__main__":
    sys.exit(main())
