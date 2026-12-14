"""Puts each app screenshot beside its mock, in docs/screenshots/mock-compare/.

    python3 scripts/mock-compare/compose.py

The mocks are drawn with headless Chrome; the app shots are the ones
src/app/MockScreenshots.test.tsx wrote into docs/screenshots/mock-compare/app/.
Needs Pillow.
"""

import os
import subprocess
import tempfile

from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
MOCKS = os.path.join(ROOT, "docs/design/screens")
OUT = os.path.join(ROOT, "docs/screenshots/mock-compare")
APP = os.path.join(OUT, "app")
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

GAP = 16
LABEL = 24

# mock file, its width, and the app shots that show the same screen
PAIRS = [
    ("Main", 1280, ["Main"]),
    ("NightCode", 1280, ["NightCode"]),
    ("Diff", 1280, ["Diff", "Diff-scrolled"]),
    ("DiffSplit", 1280, ["DiffSplit", "DiffSplit-scrolled"]),
    ("Markdown", 1280, ["Markdown"]),
    ("Edit", 1280, ["Edit"]),
    ("QuickOpen", 1280, ["QuickOpen-files", "QuickOpen-commands"]),
    ("Picker", 1280, ["Picker"]),
    ("Panels", 1360, ["Panels-search", "Panels-annotations", "Panels-changes", "Panels-links"]),
    ("Settings", 1280, ["Settings"]),
    ("Empty", 1280, ["Empty"]),
]


def mock_image(name, width, folder):
    shot = os.path.join(folder, name + ".png")
    subprocess.run(
        [
            CHROME,
            "--headless=new",
            "--force-device-scale-factor=1",
            "--hide-scrollbars",
            f"--window-size={width},800",
            f"--screenshot={shot}",
            "file://" + os.path.join(MOCKS, name + ".html"),
        ],
        check=True,
        capture_output=True,
    )
    return Image.open(shot).convert("RGB")


def app_image(name):
    image = Image.open(os.path.join(APP, name + ".png")).convert("RGB")
    return image.resize((image.width // 2, image.height // 2), Image.LANCZOS)


def labelled(image, label):
    out = Image.new("RGB", (image.width, image.height + LABEL), "#808080")
    ImageDraw.Draw(out).text((6, 6), label, fill="#ffffff")
    out.paste(image, (0, LABEL))
    return out


def row(images):
    width = sum(i.width for i in images) + GAP * (len(images) - 1)
    out = Image.new("RGB", (width, max(i.height for i in images)), "#808080")
    x = 0
    for image in images:
        out.paste(image, (x, 0))
        x += image.width + GAP
    return out


def column(images):
    height = sum(i.height for i in images) + GAP * (len(images) - 1)
    out = Image.new("RGB", (max(i.width for i in images), height), "#808080")
    y = 0
    for image in images:
        out.paste(image, (0, y))
        y += image.height + GAP
    return out


def main():
    with tempfile.TemporaryDirectory() as folder:
        for name, width, shots in PAIRS:
            mock = labelled(mock_image(name, width, folder), f"mock: {name}")
            apps = [labelled(app_image(s), f"app: {s}") for s in shots]
            if name == "Panels":
                # The mock shows four sidebars side by side: so does the row of
                # the app's sidebars, cut from the right edge of each window.
                side = [a.crop((a.width - 340, 0, a.width, a.height)) for a in apps]
                pair = column([mock, row(side)])
            else:
                pair = row([mock] + apps)
            pair.save(os.path.join(OUT, name + ".png"), optimize=True)
            print(name)


if __name__ == "__main__":
    main()
