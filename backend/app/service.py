"""Catalogue de la boîte d'arrivée, aperçus et export."""

from __future__ import annotations

import hashlib
import io
import json
import re
import threading
from pathlib import Path

from PIL import Image

from .config import Settings
from .images import detect_corners, is_supported, load_image, load_image_ex, rotate_image, warp_quad
from .metadata import Metadata, write_metadata

_BAD_PART = re.compile(r'[\\:*?"<>|\x00-\x1f]')


def photo_id(rel: Path) -> str:
    return hashlib.sha1(rel.as_posix().encode()).hexdigest()[:16]


def safe_group(group: str) -> Path:
    """Valide un chemin de groupe relatif (`1985/Vacances`) : pas de `..`, pas de chemin absolu."""
    parts = [p.strip() for p in group.replace("\\", "/").split("/") if p.strip()]
    for p in parts:
        if p in {".", ".."} or _BAD_PART.search(p) or len(p) > 100:
            raise ValueError(f"nom de groupe invalide : {p!r}")
    if not parts:
        raise ValueError("groupe vide")
    return Path(*parts)


class Service:
    def __init__(self, settings: Settings):
        self.s = settings
        for d in (settings.inbox, settings.export, settings.data / "previews"):
            d.mkdir(parents=True, exist_ok=True)
        self._state_file = settings.data / "state.json"
        self._lock = threading.Lock()

    # --- état (photos déjà exportées) ---
    def _read_state(self) -> dict[str, dict]:
        try:
            return json.loads(self._state_file.read_text())
        except (FileNotFoundError, json.JSONDecodeError):
            return {}

    def _mark_done(self, pid: str, entry: dict) -> None:
        with self._lock:
            state = self._read_state()
            state[pid] = entry
            self._state_file.write_text(json.dumps(state, ensure_ascii=False, indent=1))

    # --- catalogue ---
    def scan(self) -> dict[str, Path]:
        found: dict[str, Path] = {}
        for p in sorted(self.s.inbox.rglob("*")):
            if p.is_file() and is_supported(p) and not p.name.startswith("."):
                found[photo_id(p.relative_to(self.s.inbox))] = p
        return found

    def list_photos(self) -> list[dict]:
        state = self._read_state()
        return [
            {
                "id": pid,
                "name": p.relative_to(self.s.inbox).as_posix(),
                "size": p.stat().st_size,
                "exported": state.get(pid),
            }
            for pid, p in self.scan().items()
        ]

    def path_of(self, pid: str) -> Path:
        try:
            return self.scan()[pid]
        except KeyError:
            raise FileNotFoundError(pid) from None

    # --- aperçu ---
    def preview(self, pid: str, max_side: int = 1800, rotate: int = 0) -> tuple[bytes, str]:
        """Aperçu JPEG et source de l'image (`image`, `raw`, `raw-jxl`, `preview`), mis en cache."""
        src = self.path_of(pid)
        cache = self.s.data / "previews" / f"{pid}-{int(src.stat().st_mtime)}-{max_side}-r{rotate}.jpg"
        meta = cache.with_suffix(".src")
        if cache.exists() and meta.exists():
            return cache.read_bytes(), meta.read_text()
        img, source = load_image_ex(src)
        img = rotate_image(img, rotate)
        img.thumbnail((max_side, max_side))
        buf = io.BytesIO()
        img.save(buf, "JPEG", quality=88)
        cache.write_bytes(buf.getvalue())
        meta.write_text(source)
        return buf.getvalue(), source

    # --- export ---
    def export(
        self,
        pid: str,
        corners: list[tuple[float, float]] | None,
        group: str,
        meta: Metadata,
        auto_crop: bool = False,
        rotate: int = 0,
        mode: str = "auto",
    ) -> Path:
        src = self.path_of(pid)
        dest_dir = self.s.export / safe_group(group)
        dest_dir.mkdir(parents=True, exist_ok=True)
        img: Image.Image = rotate_image(load_image(src), rotate)
        if corners is None and auto_crop:
            corners = detect_corners(img, mode)  # None si rien de convaincant : image entière
        if corners:
            img = warp_quad(img, corners)
        dest = dest_dir / f"{src.stem}.jpg"
        n = 1
        while dest.exists():
            dest = dest_dir / f"{src.stem}-{n}.jpg"
            n += 1
        img.save(dest, "JPEG", quality=95, subsampling=0)
        write_metadata(dest, meta)
        self._mark_done(pid, {"path": dest.relative_to(self.s.export).as_posix(), "group": group})
        return dest
