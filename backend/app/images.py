"""Lecture des images (JPEG/PNG/HEIC... et RAW DNG) et traitement géométrique."""

from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageOps

RAW_EXTS = {".dng", ".cr2", ".cr3", ".nef", ".arw", ".orf", ".rw2"}
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".tif", ".tiff", ".webp"} | RAW_EXTS


def is_supported(path: Path) -> bool:
    return path.suffix.lower() in IMAGE_EXTS


def load_image_ex(path: Path) -> tuple[Image.Image, str]:
    """Charge une image en RGB, orientation appliquée, et dit d'où elle vient.

    Source : `image` (JPEG, PNG…), `raw` (LibRaw), `raw-jxl` (DNG linéaire JPEG XL, ex. Galaxy S25)
    ou `preview` (aperçu JPEG intégré, faute de pouvoir développer le RAW).
    """
    if path.suffix.lower() not in RAW_EXTS:
        with Image.open(path) as img:
            return ImageOps.exif_transpose(img).convert("RGB"), "image"
    try:
        import rawpy

        with rawpy.imread(str(path)) as raw:
            rgb = raw.postprocess(use_camera_wb=True, no_auto_bright=False, output_bps=8)
        return Image.fromarray(rgb), "raw"
    except Exception as raw_error:  # noqa: BLE001 - LibRaw refuse certains DNG (JPEG XL)
        from . import dng

        if dng.is_linear_dng(path):
            try:
                return dng.develop_linear_dng(path), "raw-jxl"
            except dng.DngUnsupported:
                pass
        preview = dng.embedded_preview(path)
        if preview is None:
            raise RuntimeError(f"RAW illisible : {raw_error}") from raw_error
        return preview, "preview"


def load_image(path: Path) -> Image.Image:
    return load_image_ex(path)[0]


def order_corners(pts: np.ndarray) -> np.ndarray:
    """Ordonne 4 points en haut-gauche, haut-droite, bas-droite, bas-gauche."""
    pts = np.asarray(pts, dtype=np.float32).reshape(4, 2)
    s = pts.sum(axis=1)
    d = np.diff(pts, axis=1).ravel()
    return np.array([pts[np.argmin(s)], pts[np.argmin(d)], pts[np.argmax(s)], pts[np.argmax(d)]], dtype=np.float32)


def warp_quad(img: Image.Image, corners: list[tuple[float, float]]) -> Image.Image:
    """Redresse le quadrilatère `corners` (coordonnées normalisées 0..1, ordre HG, HD, BD, BG)."""
    w, h = img.size
    src = order_corners(np.array(corners) * np.array([w, h], dtype=np.float32))
    top = np.linalg.norm(src[1] - src[0])
    bottom = np.linalg.norm(src[2] - src[3])
    left = np.linalg.norm(src[3] - src[0])
    right = np.linalg.norm(src[2] - src[1])
    out_w = max(int(round(max(top, bottom))), 1)
    out_h = max(int(round(max(left, right))), 1)
    dst = np.array([[0, 0], [out_w - 1, 0], [out_w - 1, out_h - 1], [0, out_h - 1]], dtype=np.float32)
    matrix = cv2.getPerspectiveTransform(src, dst)
    warped = cv2.warpPerspective(np.asarray(img), matrix, (out_w, out_h), flags=cv2.INTER_CUBIC)
    return Image.fromarray(warped)


def detect_corners(img: Image.Image) -> list[tuple[float, float]] | None:
    """Détecte le plus grand quadrilatère (la photo posée sur son support).

    Retourne 4 coins normalisés (HG, HD, BD, BG), ou None si rien de convaincant.
    """
    arr = np.asarray(img.convert("L"))
    scale = 800 / max(arr.shape)
    small = cv2.resize(arr, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA) if scale < 1 else arr
    blur = cv2.GaussianBlur(small, (5, 5), 0)
    edges = cv2.Canny(blur, 40, 120)
    edges = cv2.dilate(edges, np.ones((3, 3), np.uint8), iterations=2)
    contours, _ = cv2.findContours(edges, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    best, best_area = None, 0.0
    total = small.shape[0] * small.shape[1]
    for c in contours:
        area = cv2.contourArea(c)
        if area < total * 0.1 or area <= best_area:
            continue
        approx = cv2.approxPolyDP(c, 0.02 * cv2.arcLength(c, True), True)
        if len(approx) == 4 and cv2.isContourConvex(approx):
            best, best_area = approx, area
    if best is None:
        return None
    h, w = small.shape
    ordered = order_corners(best.reshape(4, 2)) / np.array([w, h], dtype=np.float32)
    return [(float(x), float(y)) for x, y in ordered]
