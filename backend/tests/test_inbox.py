import errno
import os
import time

import pytest
from conftest import make_linear_dng, make_scan

from app.atelier import Atelier
from app.atelier.inbox import Inbox, lot_id

LOT = "2026-11-28 14:05"
LATER = 120  # secondes après la création des fichiers : stables


@pytest.fixture
def dirs(tmp_path):
    (tmp_path / "inbox").mkdir()
    return tmp_path / "inbox", Atelier(tmp_path / "atelier")


def inbox_at(dirs, offset=LATER):
    root, atelier = dirs
    return Inbox(root, atelier, stable_seconds=30, clock=lambda: time.time() + offset)


def fill(d, *names):
    d.mkdir(parents=True, exist_ok=True)
    for n in names:
        if n.endswith(".jpg"):
            make_scan(d / n, size=(300, 200))
        elif n.endswith(".dng"):
            make_linear_dng(d / n)
        else:
            (d / n).write_text("x")
    return d


def test_lots_listing(dirs):
    root, _ = dirs
    fill(root / LOT, "a.jpg", "a.dng", "b.jpg", "notes.txt", "meta.json")
    (root / LOT / "sous-dossier").mkdir()
    (root / LOT / ".syncthing.c.jpg.tmp").write_text("x")
    (root / ".stfolder").mkdir()
    fill(root, "racine.jpg")
    lots = {lot.name: lot for lot in inbox_at(dirs).lots()}
    assert list(lots) == ["", LOT]
    lot = lots[LOT].to_dict()
    assert lot["photos"] == 2 and lot["files"] == 4  # a (JPEG + RAW), b, notes.txt
    assert lot["unsupported"] == ["meta.json", "notes.txt"]
    assert lot["subfolders"] == ["sous-dossier"]
    assert lot["pending"] == [{"name": ".syncthing.c.jpg.tmp", "reason": "réception Syncthing en cours"}]
    assert lots[""].to_dict()["name"] is None and lots[""].photos == 1


def test_recent_files_are_pending(dirs):
    root, _ = dirs
    fill(root / LOT, "a.jpg")
    lot = inbox_at(dirs, offset=0).lots()[0]
    assert lot.photos == 0 and lot.pending[0].reason == "en cours d'écriture"
    with pytest.raises(ValueError, match="rien à ouvrir"):
        inbox_at(dirs, offset=0).open(lot.id)
    assert (root / LOT / "a.jpg").exists()


def test_open_moves_lot(dirs):
    root, atelier = dirs
    fill(root / LOT, "a.jpg", "a.dng", "b.jpg", "notes.txt")
    res = inbox_at(dirs).open(lot_id(LOT)).to_dict()
    assert res["lot"] == LOT and not res["merged"] and res["moved"] == 4 and res["photos"] == 2
    assert not (root / LOT).exists()
    assert sorted(p.name for p in (atelier.root / LOT).iterdir()) == ["a.dng", "a.jpg", "b.jpg", "notes.txt"]
    photos = atelier.photos(LOT)
    assert [p.stem for p in photos] == ["a", "b"] and len(photos[0].images) == 2


def test_open_leaves_incomplete_files(dirs):
    root, atelier = dirs
    d = fill(root / LOT, "a.jpg", "b.jpg", "c.dng")
    data = (d / "b.jpg").read_bytes()
    (d / "b.jpg").write_bytes(data[: len(data) // 2])  # JPEG tronqué
    raw = (d / "c.dng").read_bytes()
    (d / "c.dng").write_bytes(raw[:-40])  # données RAW incomplètes
    res = inbox_at(dirs).open(lot_id(LOT)).to_dict()
    assert res["moved"] == 1
    assert {p["name"] for p in res["pending"]} == {"b.jpg", "c.dng"}
    assert (d / "b.jpg").exists() and (atelier.root / LOT / "a.jpg").exists()


def test_reopen_merges_and_renames_conflicts(dirs):
    root, atelier = dirs
    fill(root / LOT, "a.jpg", "b.jpg")
    inbox_at(dirs).open(lot_id(LOT))
    # arrivés ensuite : le RAW de a (même photo), une autre photo « b » (même nom), une nouvelle photo
    fill(root / LOT, "a.dng", "b.jpg", "b.dng", "c.jpg")
    res = inbox_at(dirs).open(lot_id(LOT)).to_dict()
    assert res["merged"] and res["renamed"] == {"b.jpg": "b (2).jpg", "b.dng": "b (2).dng"}
    names = sorted(p.name for p in (atelier.root / LOT).iterdir())
    assert names == ["a.dng", "a.jpg", "b (2).dng", "b (2).jpg", "b.jpg", "c.jpg"]
    assert {p.stem: len(p.images) for p in atelier.photos(LOT)} == {"a": 2, "b": 1, "b (2)": 2, "c": 1}


def test_root_files_get_a_dated_lot(dirs):
    root, atelier = dirs
    fill(root, "x.jpg")
    inbox = inbox_at(dirs)
    (lot,) = inbox.lots()
    res = inbox.open(lot.id)
    assert res.lot == time.strftime("%Y-%m-%d %H:%M", time.localtime(inbox.clock()))
    assert (atelier.root / res.lot / "x.jpg").exists() and root.is_dir()
    assert inbox.lots() == []


def test_open_across_filesystems(dirs, monkeypatch):
    root, atelier = dirs
    fill(root / LOT, "a.jpg")
    before = (root / LOT / "a.jpg").read_bytes()

    def no_link(*a):
        raise OSError(errno.EXDEV, "Invalid cross-device link")

    monkeypatch.setattr(os, "link", no_link)
    inbox_at(dirs).open(lot_id(LOT))
    assert (atelier.root / LOT / "a.jpg").read_bytes() == before and not (root / LOT).exists()


def test_failed_copy_keeps_original(dirs, monkeypatch):
    root, atelier = dirs
    fill(root / LOT, "a.jpg")
    monkeypatch.setattr(os, "link", lambda *a: (_ for _ in ()).throw(OSError(errno.EXDEV, "x")))
    monkeypatch.setattr(os, "fsync", lambda fd: (_ for _ in ()).throw(OSError(errno.ENOSPC, "disque plein")))
    with pytest.raises(OSError):
        inbox_at(dirs).open(lot_id(LOT))
    assert (root / LOT / "a.jpg").exists() and not (atelier.root / LOT / "a.jpg").exists()


def test_unknown_lot(dirs):
    with pytest.raises(FileNotFoundError):
        inbox_at(dirs).open("0123456789abcdef")


def test_api(paths, client, settings):
    d = fill(paths.inbox / LOT, "a.jpg")
    old = time.time() - LATER
    os.utime(d / "a.jpg", (old, old))
    lots = client.get("/api/atelier/inbox").json()
    # ctime récent (création du fichier) : en attente, l'API utilise l'horloge réelle
    assert lots[0]["name"] == LOT and lots[0]["pending"][0]["reason"] == "en cours d'écriture"
    assert client.post(f"/api/atelier/inbox/{lots[0]['id']}/open").status_code == 409
    assert client.post("/api/atelier/inbox/0123456789abcdef/open").status_code == 404


def test_a_phone_folder_stays_and_hides_once_empty(dirs):
    """Le dossier d'un téléphone (homelab#471) porte le marqueur de Syncthing : vidé par l'ouverture, il reste en place
    (Syncthing en a besoin) et disparaît de la liste des lots jusqu'aux prochains scans."""
    root, _ = dirs
    phone = fill(root / "alice - Scans", "a.jpg")
    (phone / ".stfolder").mkdir()
    inbox = inbox_at(dirs)
    (lot,) = inbox.lots()
    assert lot.name == "alice - Scans" and lot.photos == 1
    inbox.open(lot.id)
    assert phone.is_dir() and inbox.lots() == []
    fill(phone, "b.jpg")
    assert [x.photos for x in inbox.lots()] == [1]
