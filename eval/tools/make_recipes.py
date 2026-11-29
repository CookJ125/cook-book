# Draws two recipe photos for the recipe-check test: an index card and a cookbook page.
# Run: python3 eval/tools/make_recipes.py  (writes eval/fixtures/recipes/*.jpg)
import random
from PIL import Image, ImageDraw, ImageFilter, ImageFont

random.seed(7)
OUT = "eval/fixtures/recipes"
F = "/usr/share/fonts/truetype/dejavu/"

ITALIC = {"DejaVuSerif-BoldItalic.ttf": "/usr/share/fonts/truetype/crosextra/Caladea-BoldItalic.ttf",
          "DejaVuSerif-Italic.ttf": "/usr/share/fonts/truetype/crosextra/Caladea-Italic.ttf",
          "DejaVuSans-Oblique.ttf": "/usr/share/fonts/truetype/freefont/FreeSansOblique.ttf"}

def font(name, size):
    for path in [p for p in (ITALIC.get(name), F + name, F + "DejaVuSerif.ttf") if p]:
        try:
            return ImageFont.truetype(path, size)
        except (OSError, TypeError):
            pass
    raise SystemExit("no usable font")

def photo(card, bg, angle, name):
    w, h = card.size
    canvas = Image.new("RGB", (w + 300, h + 300), bg)
    shadow = Image.new("L", canvas.size, 0)
    ImageDraw.Draw(shadow).rectangle([170, 175, 170 + w, 175 + h], fill=110)
    canvas.paste((40, 30, 20), mask=shadow.filter(ImageFilter.GaussianBlur(18)))
    canvas.paste(card, (150, 150))
    canvas = canvas.rotate(angle, resample=Image.BICUBIC, fillcolor=bg)
    # uneven kitchen light
    light = Image.linear_gradient("L").resize(canvas.size).rotate(35)
    canvas = Image.composite(canvas, Image.new("RGB", canvas.size, (60, 50, 40)), light.point(lambda v: 170 + v // 3))
    canvas.save(f"{OUT}/{name}", quality=80)

# 1. Index card, blue ruled lines, slanted "handwriting"
card = Image.new("RGB", (1100, 700), (252, 250, 240))
d = ImageDraw.Draw(card)
d.line([(0, 95), (1100, 95)], fill=(220, 90, 90), width=3)
for y in range(140, 700, 50):
    d.line([(0, y), (1100, y)], fill=(160, 190, 225), width=2)
d.text((40, 30), "Mom's Meatloaf", font=font("DejaVuSerif-BoldItalic.ttf", 50), fill=(30, 40, 110))
lines = ["2 lbs ground beef", "1 cup bread crumbs", "1 onion, chopped fine", "2 eggs", "1/2 cup milk",
         "1/2 cup ketchup (+ more for top)", "1 tsp salt, 1/4 tsp pepper", "Bake 350 for 1 hr"]
hand = font("DejaVuSerif-Italic.ttf", 36)
for n, t in enumerate(lines):
    d.text((50 + random.randint(-6, 6), 108 + n * 50), t, font=hand, fill=(35, 45, 120))
photo(card, (150, 110, 75), 4, "recipe-meatloaf.jpg")

# 2. Cookbook page with two columns: ingredients and steps
page = Image.new("RGB", (1200, 1500), (246, 241, 228))
d = ImageDraw.Draw(page)
d.text((70, 60), "Banana Bread", font=font("DejaVuSerif-Bold.ttf", 64), fill=(60, 30, 20))
d.text((70, 145), "Makes one 9x5 loaf. Prep 15 min.", font=font("DejaVuSans-Oblique.ttf", 30), fill=(90, 80, 70))
d.text((70, 230), "INGREDIENTS", font=font("DejaVuSans-Bold.ttf", 32), fill=(150, 60, 30))
ing = ["3 ripe bananas, mashed", "1/3 cup melted butter", "1 teaspoon baking soda", "Pinch of salt",
       "3/4 cup brown sugar", "1 large egg, beaten", "1 teaspoon vanilla extract", "1 1/2 cups all-purpose flour",
       "1/2 cup chopped walnuts (optional)"]
body = font("DejaVuSerif.ttf", 32)
for n, t in enumerate(ing):
    d.text((70, 290 + n * 52), t, font=body, fill=(30, 25, 20))
d.text((70, 800), "DIRECTIONS", font=font("DejaVuSans-Bold.ttf", 32), fill=(150, 60, 30))
steps = ["1. Preheat the oven to 350°F and butter a loaf pan.", "2. Stir the melted butter into the mashed bananas.",
         "3. Mix in the baking soda and salt, then the sugar,", "    egg and vanilla. Fold in the flour and nuts.",
         "4. Pour into the pan. Bake 55 to 65 minutes,", "    until a toothpick comes out clean."]
for n, t in enumerate(steps):
    d.text((70, 860 + n * 50), t, font=font("DejaVuSerif.ttf", 30), fill=(30, 25, 20))
d.text((560, 1420), "112", font=font("DejaVuSerif.ttf", 28), fill=(120, 110, 100))
photo(page, (200, 200, 195), -3, "recipe-banana-bread.jpg")
