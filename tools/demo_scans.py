"""Génère quelques scans fictifs dans la boîte d'arrivée (`make demo`), pour voir l'interface sans photos réelles."""
import sys
from pathlib import Path

from PIL import Image, ImageDraw


def main(dest: Path) -> None:
    dest.mkdir(parents=True, exist_ok=True)
    palette = [(224, 205, 170), (190, 205, 225), (225, 190, 190)]
    for i, color in enumerate(palette, 1):
        img = Image.new("RGB", (1600, 1200), (28, 28, 30))
        d = ImageDraw.Draw(img)
        d.polygon([(250 + i * 10, 180), (1350, 230 - i * 8), (1300 - i * 5, 1000), (210, 960 + i * 6)], fill=color)
        d.ellipse([620, 420, 880, 680], fill=(120, 90, 70))
        img.save(dest / f"demo-{i:02d}.jpg", quality=92)
    print(f"{len(palette)} scans fictifs dans {dest}")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
