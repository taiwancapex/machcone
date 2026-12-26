"""Rewrites src/card-font.bin: the letters and the logo that src/png.js draws link pictures with.

    pip install pillow fonttools brotli
    python tools/card_font.py <folder with inter-v21.woff2, for example nullcline/worker/public/brand/fonts>

The file is deflated: a length (4 bytes, little endian), JSON, then the letters, one byte per pixel
with a value from 0 to 15. The font is Inter, under the SIL Open Font License.
"""
import io, json, math, os, re, struct, sys, zlib
from fontTools.ttLib import TTFont
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASCII = "".join(map(chr, range(33, 127)))
LATIN = "".join(map(chr, range(0xC0, 0x180)))
FACES = {"title": (600, 54, ASCII + LATIN), "text": (500, 30, ASCII + LATIN)}  # name: (weight, size, letters)
LOGO = 60  # pixels


def points(path):
    """The outline of a path made of M, A (circles only), L and Z."""
    out, t = [], re.findall(r"[MALZ]|-?[\d.]+", path)
    while t:
        c = t.pop(0)
        if c in "ML":
            out.append((float(t.pop(0)), float(t.pop(0))))
        elif c == "A":
            r, _, _, large, sweep, x, y = (float(t.pop(0)) for _ in range(7))
            (x0, y0), d = out[-1], math.dist(out[-1], (x, y))
            h = math.sqrt(max(0, r * r - d * d / 4)) * (1 if large != sweep else -1)
            cx, cy = (x0 + x) / 2 - h * (y - y0) / d, (y0 + y) / 2 + h * (x - x0) / d
            a, b = math.atan2(y0 - cy, x0 - cx), math.atan2(y - cy, x - cx)
            if sweep and b < a: b += 2 * math.pi
            if not sweep and b > a: b -= 2 * math.pi
            out += [(cx + r * math.cos(a + (b - a) * i / 90), cy + r * math.sin(a + (b - a) * i / 90)) for i in range(1, 91)]
    return out


def main():
    faces, pixels = {}, bytearray()

    def add(glyphs, name, image, left, top, advance):
        glyphs[name] = [left, top, image.width, image.height, advance, len(pixels)]
        pixels.extend((p + 8) // 17 for p in image.tobytes())

    for name, (weight, size, letters) in FACES.items():
        plain, font = io.BytesIO(), TTFont(os.path.join(sys.argv[1], "inter-v21.woff2"))
        known, font.flavor = font.getBestCmap(), None
        font.save(plain); plain.seek(0)
        font = ImageFont.truetype(plain, size); font.set_variation_by_axes([weight])
        glyphs = faces[name] = {" ": [0, 0, 0, 0, round(font.getlength(" ")), 0]}
        for letter in letters:
            if ord(letter) not in known: continue
            left, top, right, bottom = font.getbbox(letter, anchor="ls")
            image = Image.new("L", (right - left, bottom - top))
            ImageDraw.Draw(image).text((-left, -top), letter, font=font, fill=255, anchor="ls")
            add(glyphs, letter, image, left, top, round(font.getlength(letter)))
    logo = faces["logo"] = {}
    with open(os.path.join(ROOT, "src", "card.js"), encoding="utf-8") as f:
        paths = re.findall(r'\["(mark|wave)", "([^"]+)"\]', f.read())
    for part, name in (("mark", "m"), ("wave", "w")):
        big = Image.new("L", (LOGO * 8, LOGO * 8)); draw = ImageDraw.Draw(big)
        for p in (p for kind, p in paths if kind == part):
            draw.polygon([((x - 4) / 92 * LOGO * 8, (y - 4) / 92 * LOGO * 8) for x, y in points(p)], fill=255)
        add(logo, name, big.resize((LOGO, LOGO), Image.LANCZOS), 0, 0, 0)
    head = json.dumps(faces, separators=(",", ":")).encode()
    with open(os.path.join(ROOT, "src", "card-font.bin"), "wb") as f:
        f.write(zlib.compress(struct.pack("<I", len(head)) + head + bytes(pixels), 9))
        print(f.tell(), "bytes")


main()
