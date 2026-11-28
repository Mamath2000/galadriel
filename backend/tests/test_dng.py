import pytest
from conftest import make_linear_dng
from PIL import Image

from app import dng, images


@pytest.fixture
def jxl_dng(settings):
    settings.inbox.mkdir(parents=True, exist_ok=True)
    return make_linear_dng(settings.inbox / "s25.dng")


def test_linear_dng_detected(jxl_dng, tmp_path):
    assert dng.is_linear_dng(jxl_dng)
    other = tmp_path / "x.jpg"
    Image.new("RGB", (4, 4)).save(other)
    assert not dng.is_linear_dng(other)


def test_develop_balances_neutral(jxl_dng):
    img = dng.develop_linear_dng(jxl_dng)
    assert img.size == (160, 120)
    r, g, b = img.getpixel((2, 2))  # fond : exactement la couleur du neutre de prise de vue
    assert max(r, g, b) - min(r, g, b) < 12  # gris, malgré un brut très bleuté
    assert sum(img.getpixel((80, 60))) > sum(img.getpixel((2, 2)))  # le rectangle central reste plus clair


def test_load_image_ex_falls_back_to_jxl_decoder(jxl_dng):
    img, source = images.load_image_ex(jxl_dng)
    assert source == "raw-jxl" and img.size == (160, 120)


def test_falls_back_to_embedded_preview(jxl_dng, monkeypatch):
    def boom(_):
        raise dng.DngUnsupported("pas de décodeur JPEG XL")

    monkeypatch.setattr(dng, "develop_linear_dng", boom)
    monkeypatch.setattr(dng, "embedded_preview", lambda _: Image.new("RGB", (8, 6)))
    img, source = images.load_image_ex(jxl_dng)
    assert source == "preview" and img.size == (8, 6)


def test_unreadable_raw_is_an_error(jxl_dng, monkeypatch):
    monkeypatch.setattr(dng, "develop_linear_dng", lambda _: (_ for _ in ()).throw(dng.DngUnsupported("x")))
    monkeypatch.setattr(dng, "embedded_preview", lambda _: None)
    with pytest.raises(RuntimeError):
        images.load_image_ex(jxl_dng)


def test_api_reports_source(client, jxl_dng):
    pid = client.get("/api/photos").json()[0]["id"]
    r = client.get(f"/api/photos/{pid}/preview")
    assert r.status_code == 200 and r.headers["X-Galadriel-Source"] == "raw-jxl"
    assert client.get(f"/api/photos/{pid}/info").json() == {"source": "raw-jxl"}
