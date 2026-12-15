"""Socle « Instance » (homelab#456) : chemins dérivés d'un seul endroit, un verrou d'écriture par bibliothèque."""

from __future__ import annotations

import dataclasses
import threading

from PIL import Image

from app.db import Database
from app.instance import Instance, InstancePaths
from app.library.ops import Request
from app.library.writer import write_lock
from app.main import create_app


def test_paths_come_from_the_settings(settings):
    paths = InstancePaths.from_settings(settings)
    assert paths.library == settings.library and paths.inbox == settings.inbox
    assert paths.atelier == settings.atelier and paths.archive == settings.archive
    assert paths.thumbs == settings.thumbs  # emplacement des miniatures inchangé
    assert paths.library_previews == settings.data / "library-previews"
    assert paths.atelier_previews == settings.data / "atelier-previews"
    assert paths.recent_places == settings.data / "places.json"


def test_the_app_runs_on_one_instance(settings):
    app = create_app(settings)
    inst = app.state.instance
    assert isinstance(inst, Instance)
    assert app.state.ops is inst.ops and app.state.plan_run is inst.plan_run and app.state.inbox is inst.inbox
    assert inst.write_lock is write_lock(settings.library)


def test_one_lock_per_library(tmp_path):
    a, b = tmp_path / "a" / "library", tmp_path / "b" / "library"
    assert write_lock(a) is write_lock(a)
    assert write_lock(a) is write_lock(tmp_path / "a" / ".." / "a" / "library")  # même dossier, même verrou
    assert write_lock(a) is not write_lock(b)


def instance(root, name: str) -> Instance:
    base = root / name
    paths = InstancePaths(
        library=base / "library",
        inbox=base / "inbox",
        atelier=base / "atelier",
        archive=base / "archive",
        state=base / "state",
    )
    (paths.library / "2020").mkdir(parents=True)
    Image.new("RGB", (32, 24), "gray").save(paths.library / "2020" / f"{name}.jpg", "JPEG")
    paths.state.mkdir(parents=True)
    db = Database(f"sqlite:///{paths.state / 'galadriel.db'}")
    db.upgrade()
    inst = Instance(paths, db, id=name)
    inst.scanner(make_thumbs=False).scan()
    return inst


def test_a_write_in_one_instance_does_not_block_another(tmp_path):
    one, two = instance(tmp_path, "one"), instance(tmp_path, "two")
    assert one.write_lock is not two.write_lock
    with two.db.session() as s:
        from app.db.models import Folder

        root_id = s.query(Folder.id).filter(Folder.rel_path == "").scalar()
    held = threading.Event()
    release = threading.Event()

    def busy():
        with one.write_lock:  # une longue écriture dans la première instance
            held.set()
            release.wait(10)

    t = threading.Thread(target=busy)
    t.start()
    try:
        assert held.wait(5)
        op = two.ops.run(Request("create_folder", parent=root_id, name="Nouveau"), "bob")
        assert op["status"] == "done" and (two.paths.library / "Nouveau").is_dir()
        assert not (one.paths.library / "Nouveau").exists()
    finally:
        release.set()
        t.join()
    one.db.dispose()
    two.db.dispose()


def test_settings_replace_keeps_working(settings):
    # Les tests et la CLI construisent encore la configuration à la main : l'instance suit ces dossiers.
    moved = dataclasses.replace(settings, library=settings.library.parent / "autre")
    assert InstancePaths.from_settings(moved).library == moved.library
