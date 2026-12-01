import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from app.auth.api import COOKIE
from app.auth.passwords import hash_password
from app.config import Settings
from app.db.models import User, UserProfile
from app.main import create_app

PASSWORD = "correct horse battery staple"


def authed(app, profile: str = "admin", username: str | None = None) -> TestClient:
    """Client de test connecté : compte créé en base (sans mot de passe temporaire), cookie de session posé."""
    username = username or f"test-{profile}"
    with app.state.db.session() as s:
        user = s.query(User).filter(User.username == username).one_or_none()
        if user is None:
            user = User(
                username=username,
                profile=UserProfile(profile),
                password_hash=hash_password(PASSWORD),
                must_change_password=False,
            )
            s.add(user)
            s.flush()
    client = TestClient(app)
    client.cookies.set(COOKIE, app.state.auth.open_session(user, "testclient", "pytest"))
    return client


@pytest.fixture
def settings(tmp_path):
    return Settings(
        inbox=tmp_path / "inbox",
        data=tmp_path / "state",
        library=tmp_path / "library",
        atelier=tmp_path / "atelier",
        archive=tmp_path / "archive",
    )


@pytest.fixture
def client(settings):
    return authed(create_app(settings))


def make_scan(path, size=(1200, 900)):
    """Photo claire inclinée posée sur fond sombre, avec un EXIF « téléphone » à effacer."""
    img = Image.new("RGB", size, (30, 30, 30))
    d = ImageDraw.Draw(img)
    d.polygon([(200, 150), (1000, 200), (950, 750), (150, 700)], fill=(220, 210, 190))
    exif = Image.Exif()
    exif[0x0110] = "Pixel 9"  # Model
    img.save(path, "JPEG", exif=exif)
    return path


def make_linear_dng(path, size=(160, 120)):
    """Petit DNG « Linear Raw » compressé en JPEG XL, comme ceux du Galaxy S25 (neutre de prise de vue bleuté)."""
    import tifffile

    w, h = size
    a = np.zeros((h, w, 3), np.uint16)
    a[...] = (2000, 4000, 2600)
    a[h // 6 : h - h // 6, w // 5 : w - w // 5] = (3000, 6000, 3900)
    tags = [
        (50728, 5, 3, (31, 64, 1, 1, 675, 1024), False),  # AsShotNeutral
        (
            50721,
            10,
            9,
            (871, 1024, -206, 1024, -143, 1024, -466, 1024, 1441, 1024, 24, 1024, -108, 1024, 313, 1024, 419, 1024),
            False,
        ),  # ColorMatrix1
        (50717, 3, 3, (16383,) * 3, False),  # WhiteLevel
        (50714, 3, 3, (0,) * 3, False),  # BlackLevel
    ]
    tifffile.imwrite(path, a, photometric=34892, planarconfig="contig", compression="jpegxl", extratags=tags)
    return path


def make_slide(path, size=(1200, 900), rect=(150, 110, 1050, 790)):
    """Diapositive : image claire (avec un bas sombre) dans un cadre noir."""
    img = Image.new("RGB", size, (18, 16, 18))
    d = ImageDraw.Draw(img)
    x0, y0, x1, y1 = rect
    d.rectangle(rect, fill=(200, 205, 215))
    d.rectangle((x0, y1 - 160, x1, y1), fill=(70, 65, 110))  # zone sombre en bas de l'image
    d.ellipse((500, 300, 700, 500), fill=(120, 90, 80))
    img.save(path, "JPEG", quality=92)
    return path
