"""Draw the sample receipts in eval/cases/receipts.json and make them look like
phone photos: tilted, shadowed, slightly blurred, creased, on a table.
Run from the repo root: python eval/tools/make_receipts.py  (needs Pillow + numpy)."""
import json, math, random
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[1]
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"
W, SIZE, LINE = 1000, 37, 54
BG = {"wood": (122, 86, 58), "counter": (196, 192, 184), "dark": (48, 50, 56)}

def draw_receipt(case):
    rows = [(s, "", "c") for s in case["store"]] + [(case["date"], "", "c"), ("", "", "l")]
    rows += [(a, b, "l") for a, b in case["lines"]] + [("", "", "l")]
    rows += [(a, b, "l") for a, b in case["footer"]]
    rows += [("", "", "l"), ("THANK YOU - PLEASE COME AGAIN", "", "c")]
    h = 60 + LINE * len(rows) + 60
    img = Image.new("L", (W, h), 250)
    d = ImageDraw.Draw(img)
    f = ImageFont.truetype(FONT, SIZE)
    y = 40
    for left, right, align in rows:
        if align == "c":
            tw = d.textlength(left, font=f); d.text(((W - tw) / 2, y), left, font=f, fill=20)
        else:
            d.text((55, y), left, font=f, fill=20)
            if right:
                tw = d.textlength(right, font=f); d.text((W - 55 - tw, y), right, font=f, fill=20)
        y += LINE
    return img

def photograph(paper, style, seed):
    rnd = random.Random(seed)
    a = np.asarray(paper).astype(np.float32)
    fade = style.get("fade", 0)
    if fade:  # thermal fade: ink lighter, uneven
        ys = np.linspace(0, 1, a.shape[0])[:, None]
        streak = 0.5 + 0.5 * np.sin(ys * 9 + rnd.random() * 6)
        ink = 255 - a
        a = 255 - ink * (1 - fade * (0.55 + 0.45 * streak))
    a += np.random.default_rng(seed).normal(0, 6, a.shape)  # paper grain
    paper = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).convert("RGB")
    # creases: soft light/dark bands across the paper
    cr = style.get("crumple", 0)
    if cr:
        arr = np.asarray(paper).astype(np.float32)
        hh, ww = arr.shape[:2]
        yy, xx = np.mgrid[0:hh, 0:ww]
        shade = np.zeros((hh, ww), np.float32)
        for _ in range(int(3 + 5 * cr)):
            ang = rnd.uniform(-0.4, 0.4); off = rnd.uniform(0, hh)
            dist = (yy - off - np.tan(ang) * (xx - ww / 2))
            shade += cr * 14 * np.tanh(dist / rnd.uniform(4, 14)) * np.exp(-np.abs(dist) / 60)
        arr += shade[..., None]
        paper = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))
    # place on a table
    pw, ph = paper.size
    cw, ch = int(pw * 1.5), int(ph * 1.15)
    base = np.full((ch, cw, 3), BG[style.get("bg", "counter")], np.float32)
    base += np.random.default_rng(seed + 1).normal(0, 10, base.shape)
    canvas = Image.fromarray(np.clip(base, 0, 255).astype(np.uint8))
    canvas.paste(paper, ((cw - pw) // 2, (ch - ph) // 2))
    canvas = canvas.rotate(style.get("tilt", 0), resample=Image.BICUBIC, fillcolor=BG[style.get("bg", "counter")])
    p = style.get("perspective", 0)
    if p:  # phone held at an angle: top narrower than bottom
        w2, h2 = canvas.size; dx = w2 * p
        canvas = canvas.transform(canvas.size, Image.QUAD, (dx, 0, 0, h2, w2, h2, w2 - dx, 0), resample=Image.BICUBIC)
    # lighting: a hand/phone shadow from one corner plus vignette
    arr = np.asarray(canvas).astype(np.float32)
    hh, ww = arr.shape[:2]
    yy, xx = np.mgrid[0:hh, 0:ww]
    sx, sy = rnd.uniform(0.6, 1.0) * ww, rnd.uniform(0, 0.3) * hh
    d = np.sqrt((xx - sx) ** 2 + (yy - sy) ** 2) / max(ww, hh)
    light = 1 - style.get("shadow", 0.3) * np.clip(1 - d * 1.6, 0, 1)
    vig = 1 - 0.25 * (((xx / ww - 0.5) ** 2 + (yy / hh - 0.5) ** 2) * 2)
    arr = arr * (light * vig)[..., None] * np.array([1.0, 0.97, 0.9])  # warm kitchen light
    img = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))
    img = img.filter(ImageFilter.GaussianBlur(style.get("blur", 0.8)))
    s = min(1, 2000 / max(img.size))  # the app sends receipts at 2000px max
    return img.resize((int(img.width * s), int(img.height * s)), Image.LANCZOS)

cases = json.loads((ROOT / "cases/receipts.json").read_text())["cases"]
for i, c in enumerate(cases):
    if "lines" not in c:
        continue
    out = ROOT / "fixtures/receipts" / f"{c['id']}.jpg"
    photograph(draw_receipt(c), c["style"], 1000 + i).save(out, quality=82)
    print("wrote", out.relative_to(ROOT.parent))
