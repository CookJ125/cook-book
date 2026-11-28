// Download freely licensed sample fridge and pantry photos from Wikimedia Commons into
// eval/fixtures/photos/sample/ at 2000px wide, the size the app sends. Sources and licenses: commons.wikimedia.org/wiki/File:<name>.
//   node eval/tools/fetch-sample-photos.mjs
import { mkdirSync, writeFileSync, existsSync } from "node:fs";

const FILES = {
  "shelf-fridge-night": "Open_refrigerator_with_food_at_night.jpg",
  "shelf-fridge-2011": "Food_into_a_refrigerator_-_20111002.jpg",
  "shelf-fridge-double": "Inside_of_double_sided_refrigerator.jpg",
  "shelf-freezer-door": "Freezer_door_open_on_refrigerator_in_home_kitchen_in_New_Orleans,_March_2025.jpg",
  "shelf-fridge-produce": "Fruits_and_Vegetables_in_Refrigerator.jpg",
  "shelf-fridge-fsis-0109": "Food_Safety_-_Cut_Waste_in_Refrigerators_(20200608-FSIS-LSC-0109).jpg",
  "shelf-fridge-fsis-0090": "Food_Safety_-_Cut_Waste_in_Refrigerators_(20200605-FSIS-LSC-0090).jpg",
  "shelf-pantry-vorrat": "Vorratskammer.jpg",
};
const dir = "eval/fixtures/photos/sample";
mkdirSync(dir, { recursive: true });
for (const [name, file] of Object.entries(FILES)) {
  const out = `${dir}/${name}.jpg`;
  if (existsSync(out)) continue;
  const url = `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file)}?width=2000`;
  const res = await fetch(url, { headers: { "user-agent": "cookbook-eval/1.0 (model comparison test)" } });
  if (!res.ok) { console.warn(`${name}: ${res.status}`); continue; }
  writeFileSync(out, Buffer.from(await res.arrayBuffer()));
  console.log("saved", out);
  await new Promise((r) => setTimeout(r, 1000));
}
