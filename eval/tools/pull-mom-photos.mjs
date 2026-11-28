// Download the photos saved from the app's "Test photos" screen, for the model comparison.
// Read-only: it never changes anything in the app.
//   node eval/tools/pull-mom-photos.mjs "https://cookbook.cookj125.workers.dev/?k=HOUSEHOLD_KEY"
// Photos land in eval/fixtures/photos/mom/ (kept out of git), named <kind>-<id>.jpg, with notes.json.
import { mkdirSync, writeFileSync, existsSync } from "node:fs";

const link = new URL(process.argv[2] ?? "");
const key = link.searchParams.get("k");
if (!key) throw new Error("Pass the household link (with ?k=...)");
const get = (path) => fetch(new URL(`/api/${path}`, link), { headers: { "x-cookbook-key": key } });

const dir = "eval/fixtures/photos/mom";
mkdirSync(dir, { recursive: true });
const res = await get("testphotos");
if (!res.ok) throw new Error(`List failed: ${res.status}`);
const { photos } = await res.json();
const notes = {};
let fresh = 0;
for (const p of photos) {
  const file = `${dir}/${p.kind}-${p.id}.jpg`;
  if (p.note) notes[`mom/${p.kind}-${p.id}`] = p.note;
  if (existsSync(file)) continue;
  const img = await get(`testphotos/${p.id}`);
  if (!img.ok) { console.warn(`photo ${p.id}: ${img.status}`); continue; }
  writeFileSync(file, Buffer.from(await img.arrayBuffer()));
  fresh++;
}
writeFileSync(`${dir}/notes.json`, JSON.stringify(notes, null, 2));
const by = photos.reduce((a, p) => ((a[p.kind] = (a[p.kind] ?? 0) + 1), a), {});
console.log(`${photos.length} photos (${JSON.stringify(by)}), ${fresh} new, saved in ${dir}`);
