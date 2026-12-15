"""Outils de release : version (tools/release-lib.sh) et épinglage de l'image (tools/pin-image.sh)."""

import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
DIGEST = "sha256:" + "ab" * 32
OTHER = "sha256:" + "cd" * 32


def bash(script: str, cwd: Path = ROOT) -> subprocess.CompletedProcess:
    return subprocess.run(["bash", "-c", script], cwd=cwd, capture_output=True, text=True, check=False)


@pytest.mark.parametrize(
    ("action", "expected"),
    [("release", "1.2.4"), ("release-minor", "1.3.0"), ("release-major", "2.0.0")],
)
def test_next_version(action, expected):
    r = bash(f". tools/release-lib.sh && next_version 1.2.3 {action}")
    assert r.stdout.strip() == expected


def test_current_version_matches_pyproject():
    r = bash(". tools/release-lib.sh && current_version")
    assert r.stdout.strip().count(".") == 2
    assert f'version = "{r.stdout.strip()}"' in (ROOT / "backend/pyproject.toml").read_text()


def test_set_pyproject_version_changes_only_the_project_version(tmp_path):
    f = tmp_path / "pyproject.toml"
    f.write_text(
        '[project]\nname = "x"\nversion = "0.1.0"\nrequires-python = ">=3.11"\n[tool.ruff]\ntarget-version = "py311"\n'
    )
    r = bash(f". tools/release-lib.sh && set_pyproject_version 0.2.0 {f} && current_version {f}")
    assert r.returncode == 0 and r.stdout.strip() == "0.2.0"
    text = f.read_text()
    assert 'requires-python = ">=3.11"' in text and 'target-version = "py311"' in text


@pytest.mark.parametrize("bad", ["1.2", "x.y.z", "1.2.3; rm", ""])
def test_set_pyproject_version_rejects_bad_versions(tmp_path, bad):
    f = tmp_path / "pyproject.toml"
    f.write_text('[project]\nversion = "0.1.0"\n')
    r = bash(f'. tools/release-lib.sh && set_pyproject_version "{bad}" {f}')
    assert r.returncode != 0 and 'version = "0.1.0"' in f.read_text()


def pin(tmp_path: Path, digest: str, compose: str | None = None):
    f = tmp_path / "docker-compose.yml"
    f.write_text(compose if compose is not None else (ROOT / "compose.unraid.yml").read_text())
    r = subprocess.run(
        ["sh", "-s", "--", digest],
        stdin=(ROOT / "tools/pin-image.sh").open(),
        cwd=tmp_path,
        capture_output=True,
        text=True,
        check=False,
    )
    return r, f


def test_pin_image_pins_the_digest_and_keeps_a_backup(tmp_path):
    original = (ROOT / "compose.unraid.yml").read_text()
    r, f = pin(tmp_path, DIGEST)
    assert r.returncode == 0, r.stderr
    assert f"image: mathmath350/galadriel:dev@{DIGEST}" in f.read_text()
    assert (tmp_path / "docker-compose.yml.bak").read_text() == original
    # le reste du fichier n'a pas bougé
    assert f.read_text().replace(f"@{DIGEST}", "") == original


def test_pin_image_can_be_run_again(tmp_path):
    r, f = pin(tmp_path, DIGEST)
    assert r.returncode == 0
    r2 = subprocess.run(
        ["sh", "-s", "--", OTHER],
        stdin=(ROOT / "tools/pin-image.sh").open(),
        cwd=tmp_path,
        capture_output=True,
        text=True,
    )
    assert r2.returncode == 0
    text = f.read_text()
    assert OTHER in text and DIGEST not in text


@pytest.mark.parametrize("bad", ["", "abc", "sha256:xyz", "sha256:" + "ab" * 31])
def test_pin_image_rejects_a_bad_digest(tmp_path, bad):
    r, f = pin(tmp_path, bad)
    assert r.returncode != 0
    assert f.read_text() == (ROOT / "compose.unraid.yml").read_text()  # rien n'a été modifié
    assert not (tmp_path / "docker-compose.yml.bak").exists()


def test_pin_image_refuses_a_compose_without_exactly_one_image_line(tmp_path):
    none, f = pin(tmp_path, DIGEST, "services:\n  galadriel:\n    image: autre/image:dev\n")
    assert none.returncode != 0 and "autre/image:dev" in f.read_text()
    twice = "services:\n  a:\n    image: mathmath350/galadriel:dev\n  b:\n    image: mathmath350/galadriel:dev\n"
    many, f2 = pin(tmp_path, DIGEST, twice)
    assert many.returncode != 0 and "@sha256" not in f2.read_text()


def test_unraid_compose_is_hardened_and_runs_as_the_unraid_user():
    text = (ROOT / "compose.unraid.yml").read_text()
    assert 'user: "${PUID:-99}:${PGID:-100}"' in text
    assert "read_only: true" in text and "cap_drop: [ALL]" in text and "no-new-privileges:true" in text
    # une seule racine de données (base commune, GeoNames, instances) ; toutes les instances sont servies (homelab#459)
    assert "}:/data\n" in text and "GALADRIEL_INSTANCE" not in text


@pytest.mark.skipif(shutil.which("make") is None, reason="make absent")
def test_make_publish_builds_the_ssh_commands():
    r = subprocess.run(
        ["make", "-n", "publish", "YES=1", "UNRAID_SSH=tour", "UNRAID_DIR=/srv/galadriel"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    assert r.returncode == 0, r.stderr
    assert "ssh tour" in r.stdout and "cd /srv/galadriel" in r.stdout and "pin-image.sh" in r.stdout
    assert "docker compose -f docker-compose.yml pull galadriel" in r.stdout
