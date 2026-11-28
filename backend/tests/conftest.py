import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from app.config import Settings
from app.main import create_app


@pytest.fixture
def settings(tmp_path):
    return Settings(inbox=tmp_path / "inbox", export=tmp_path / "export", data=tmp_path / "state")


@pytest.fixture
def client(settings):
    return TestClient(create_app(settings))


def make_scan(path, size=(1200, 900)):
    """Photo claire inclinée posée sur fond sombre, avec un EXIF « téléphone » à effacer."""
    img = Image.new("RGB", size, (30, 30, 30))
    d = ImageDraw.Draw(img)
    d.polygon([(200, 150), (1000, 200), (950, 750), (150, 700)], fill=(220, 210, 190))
    exif = Image.Exif()
    exif[0x0110] = "Pixel 9"  # Model
    img.save(path, "JPEG", exif=exif)
    return path
