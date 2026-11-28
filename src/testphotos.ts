// Temporary: photos taken for the AI model accuracy test (the "Test" tab).
// They are only stored here; nothing reads them into the kitchen list.
// Remove this file, its route in worker.ts and the test_photos table when testing ends.
import { BadInput } from "./store";

const KINDS = ["receipt", "shelf", "item"] as const;
type Kind = (typeof KINDS)[number];
const MAX_BYTES = 1_900_000; // D1 keeps a value under 2 MB; the app shrinks photos below this

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

function decode(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Routes under /api/testphotos. Returns null for anything else. */
export async function testPhotos(req: Request, db: D1Database, household: number, idPart: string | undefined): Promise<Response | null> {
  const m = req.method;
  const id = idPart ? Number(idPart) : NaN;

  if (!idPart && m === "GET") {
    const rows = await db
      .prepare("SELECT id,kind,note,created_at,length(jpeg) AS bytes FROM test_photos WHERE household_id=? AND deleted_at IS NULL ORDER BY id")
      .bind(household).all();
    return json({ photos: rows.results });
  }

  if (!idPart && m === "POST") {
    const b = ((await req.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
    const kind = b.kind as Kind;
    if (!KINDS.includes(kind)) throw new BadInput("kind must be receipt, shelf or item");
    if (typeof b.image !== "string" || !b.image) throw new BadInput("image is required");
    let bytes: Uint8Array;
    try {
      bytes = decode(b.image);
    } catch {
      throw new BadInput("That photo couldn't be read.");
    }
    if (bytes.length > MAX_BYTES) throw new BadInput("That photo is too big.");
    const note = typeof b.note === "string" ? b.note.trim().slice(0, 500) : "";
    const row = await db
      .prepare("INSERT INTO test_photos (household_id,kind,note,jpeg) VALUES (?,?,?,?) RETURNING id")
      .bind(household, kind, note, bytes).first<{ id: number }>();
    return json({ id: row!.id });
  }

  if (Number.isInteger(id) && m === "GET") {
    const row = await db
      .prepare("SELECT jpeg FROM test_photos WHERE id=? AND household_id=? AND deleted_at IS NULL")
      .bind(id, household).first<{ jpeg: ArrayBuffer | number[] }>();
    if (!row) return json({ error: "not found" }, 404);
    const body = row.jpeg instanceof ArrayBuffer ? row.jpeg : new Uint8Array(row.jpeg);
    return new Response(body, { headers: { "content-type": "image/jpeg", "cache-control": "no-store" } });
  }

  if (Number.isInteger(id) && m === "DELETE") {
    await db
      .prepare("UPDATE test_photos SET deleted_at=datetime('now') WHERE id=? AND household_id=?")
      .bind(id, household).run();
    return json({ ok: true });
  }
  return null;
}
