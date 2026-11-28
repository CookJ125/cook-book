// Database reads and writes. Every query is scoped to one household.
import { cleanName, guessLocation, needsRestock, LEVELS, LOCATIONS, type Kind, type Level, type Location } from "./logic";

export interface Item {
  id: number;
  name: string;
  location: Location;
  kind: Kind;
  level: Level;
  count: number;
  updated_at: string;
}
export interface Staple {
  id: number;
  name: string;
}
export interface ToBuy {
  id: number;
  name: string;
  item_id: number | null;
  staple_id: number | null;
  auto: number;
}

export class BadInput extends Error {}

const now = () => new Date().toISOString();

function str(v: unknown, field: string, max = 80): string {
  if (typeof v !== "string" || !v.trim()) throw new BadInput(`${field} is required`);
  return cleanName(v).slice(0, max);
}

export class Store {
  constructor(private db: D1Database, private household: number) {}

  async state() {
    const [items, staples, tobuy] = await Promise.all([
      this.db
        .prepare("SELECT id,name,location,kind,level,count,updated_at FROM items WHERE household_id=? AND deleted_at IS NULL ORDER BY name COLLATE NOCASE")
        .bind(this.household).all<Item>(),
      this.db
        .prepare("SELECT id,name FROM staples WHERE household_id=? AND deleted_at IS NULL ORDER BY name COLLATE NOCASE")
        .bind(this.household).all<Staple>(),
      this.db
        .prepare("SELECT id,name,item_id,staple_id,auto FROM tobuy WHERE household_id=? AND deleted_at IS NULL ORDER BY id")
        .bind(this.household).all<ToBuy>(),
    ]);
    return { items: items.results, staples: staples.results, tobuy: tobuy.results };
  }

  // ---- items ----

  async getItem(id: number): Promise<Item | null> {
    return this.db
      .prepare("SELECT id,name,location,kind,level,count,updated_at FROM items WHERE id=? AND household_id=? AND deleted_at IS NULL")
      .bind(id, this.household).first<Item>();
  }

  async addItems(input: unknown): Promise<Item[]> {
    if (!Array.isArray(input) || input.length === 0 || input.length > 100) throw new BadInput("items must be a list of 1-100");
    const out: Item[] = [];
    for (const raw of input) {
      const r = (raw ?? {}) as Record<string, unknown>;
      const name = str(r.name, "name");
      const location = LOCATIONS.includes(r.location as Location) ? (r.location as Location) : guessLocation(name);
      const kind: Kind = r.kind === "count" ? "count" : "level";
      const count = kind === "count" ? Math.max(0, Math.min(999, Math.round(Number(r.count) || 1))) : 1;
      const level: Level = LEVELS.includes(r.level as Level) ? (r.level as Level) : "full";
      const row = await this.db
        .prepare("INSERT INTO items (household_id,name,location,kind,level,count,updated_at) VALUES (?,?,?,?,?,?,?) RETURNING id,name,location,kind,level,count,updated_at")
        .bind(this.household, name, location, kind, level, count, now()).first<Item>();
      out.push(row!);
      await this.syncAuto(row!);
    }
    return out;
  }

  async updateItem(id: number, patch: unknown): Promise<Item> {
    const item = await this.getItem(id);
    if (!item) throw new BadInput("no such item");
    const p = (patch ?? {}) as Record<string, unknown>;
    const next: Item = { ...item };
    if (p.name !== undefined) next.name = str(p.name, "name");
    if (p.location !== undefined) {
      if (!LOCATIONS.includes(p.location as Location)) throw new BadInput("bad location");
      next.location = p.location as Location;
    }
    if (p.kind !== undefined) {
      if (p.kind !== "level" && p.kind !== "count") throw new BadInput("bad kind");
      next.kind = p.kind;
    }
    if (p.level !== undefined) {
      if (!LEVELS.includes(p.level as Level)) throw new BadInput("bad level");
      next.level = p.level as Level;
    }
    if (p.count !== undefined) {
      const c = Number(p.count);
      if (!Number.isFinite(c)) throw new BadInput("bad count");
      next.count = Math.max(0, Math.min(999, Math.round(c)));
    }
    next.updated_at = now();
    await this.db
      .prepare("UPDATE items SET name=?,location=?,kind=?,level=?,count=?,updated_at=? WHERE id=? AND household_id=?")
      .bind(next.name, next.location, next.kind, next.level, next.count, next.updated_at, id, this.household).run();
    if (next.name !== item.name)
      await this.db
        .prepare("UPDATE tobuy SET name=? WHERE item_id=? AND household_id=? AND deleted_at IS NULL")
        .bind(next.name, id, this.household).run();
    await this.syncAuto(next);
    return next;
  }

  async deleteItem(id: number) {
    await this.softDelete("items", id);
    await this.db
      .prepare("UPDATE tobuy SET deleted_at=? WHERE item_id=? AND auto=1 AND household_id=? AND deleted_at IS NULL")
      .bind(now(), id, this.household).run();
  }

  async restoreItem(id: number) {
    await this.restore("items", id);
    const item = await this.getItem(id);
    if (item) await this.syncAuto(item);
  }

  /** Keep the to-buy list in step with an item: add it when it runs low, drop the auto entry when restocked. */
  private async syncAuto(item: Item) {
    const open = await this.db
      .prepare("SELECT id FROM tobuy WHERE item_id=? AND household_id=? AND deleted_at IS NULL")
      .bind(item.id, this.household).first<{ id: number }>();
    if (needsRestock(item)) {
      if (!open)
        await this.db
          .prepare("INSERT INTO tobuy (household_id,name,item_id,auto,updated_at) VALUES (?,?,?,1,?)")
          .bind(this.household, item.name, item.id, now()).run();
    } else {
      await this.db
        .prepare("UPDATE tobuy SET deleted_at=? WHERE item_id=? AND auto=1 AND household_id=? AND deleted_at IS NULL")
        .bind(now(), item.id, this.household).run();
    }
  }

  // ---- staples ----

  async addStaple(input: unknown): Promise<Staple> {
    const name = str((input as Record<string, unknown>)?.name, "name");
    return (await this.db
      .prepare("INSERT INTO staples (household_id,name,updated_at) VALUES (?,?,?) RETURNING id,name")
      .bind(this.household, name, now()).first<Staple>())!;
  }

  async renameStaple(id: number, input: unknown) {
    const name = str((input as Record<string, unknown>)?.name, "name");
    await this.db
      .prepare("UPDATE staples SET name=?,updated_at=? WHERE id=? AND household_id=? AND deleted_at IS NULL")
      .bind(name, now(), id, this.household).run();
    return { id, name };
  }

  // ---- to buy ----

  async addToBuy(input: unknown): Promise<ToBuy> {
    const r = (input ?? {}) as Record<string, unknown>;
    const name = str(r.name, "name");
    const stapleId = typeof r.staple_id === "number" ? r.staple_id : null;
    if (stapleId !== null) {
      const dup = await this.db
        .prepare("SELECT id,name,item_id,staple_id,auto FROM tobuy WHERE staple_id=? AND household_id=? AND deleted_at IS NULL")
        .bind(stapleId, this.household).first<ToBuy>();
      if (dup) return dup;
    }
    return (await this.db
      .prepare("INSERT INTO tobuy (household_id,name,staple_id,auto,updated_at) VALUES (?,?,?,0,?) RETURNING id,name,item_id,staple_id,auto")
      .bind(this.household, name, stapleId, now()).first<ToBuy>())!;
  }

  async renameToBuy(id: number, input: unknown) {
    const name = str((input as Record<string, unknown>)?.name, "name");
    await this.db
      .prepare("UPDATE tobuy SET name=?,updated_at=? WHERE id=? AND household_id=? AND deleted_at IS NULL")
      .bind(name, now(), id, this.household).run();
    return { id, name };
  }

  /**
   * Cross an entry off because it was bought. A linked item goes back to Full
   * (or 1 if counted). Returns the item as it was, so the app can undo.
   */
  async bought(id: number): Promise<{ before: Item | null; after: Item | null }> {
    const entry = await this.db
      .prepare("SELECT item_id FROM tobuy WHERE id=? AND household_id=? AND deleted_at IS NULL")
      .bind(id, this.household).first<{ item_id: number | null }>();
    if (!entry) throw new BadInput("no such entry");
    await this.softDelete("tobuy", id);
    if (entry.item_id === null) return { before: null, after: null };
    const before = await this.getItem(entry.item_id);
    if (!before) return { before: null, after: null };
    const after = await this.updateItem(before.id, before.kind === "count" ? { count: Math.max(1, before.count) } : { level: "full" });
    return { before, after };
  }

  /** Undo bought(): put the entry back first, so restoring the item doesn't add a second entry. */
  async unbought(id: number, before: unknown) {
    await this.restore("tobuy", id);
    const b = before as Partial<Item> | null;
    if (b && typeof b.id === "number") await this.updateItem(b.id, { level: b.level, count: b.count });
  }

  // ---- shared ----

  async softDelete(table: "items" | "staples" | "tobuy", id: number) {
    await this.db
      .prepare(`UPDATE ${table} SET deleted_at=? WHERE id=? AND household_id=? AND deleted_at IS NULL`)
      .bind(now(), id, this.household).run();
  }

  async restore(table: "items" | "staples" | "tobuy", id: number) {
    await this.db
      .prepare(`UPDATE ${table} SET deleted_at=NULL WHERE id=? AND household_id=?`)
      .bind(id, this.household).run();
  }

  /** Count one AI call for today. False once the daily cap is reached. */
  async takeAiCall(cap: number): Promise<boolean> {
    const day = now().slice(0, 10);
    const row = await this.db
      .prepare("INSERT INTO ai_usage (household_id,day,calls) VALUES (?,?,1) ON CONFLICT(household_id,day) DO UPDATE SET calls=calls+1 RETURNING calls")
      .bind(this.household, day).first<{ calls: number }>();
    return (row?.calls ?? 0) <= cap;
  }
}

export async function hashKey(key: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function findHousehold(db: D1Database, key: string): Promise<number | null> {
  if (!key || key.length < 16) return null;
  const row = await db.prepare("SELECT id FROM households WHERE key_hash=?").bind(await hashKey(key)).first<{ id: number }>();
  return row?.id ?? null;
}
