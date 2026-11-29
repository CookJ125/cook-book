// Runs the real worker code against a local, in-memory copy of the database.
import { readdirSync, readFileSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import type Anthropic from "@anthropic-ai/sdk";
import { Ai } from "../src/ai";
import { handle, type Deps, type Env } from "../src/worker";
import { hashKey } from "../src/store";

export const KEY = "test-household-key-0123456789";
export const OTHER_KEY = "other-household-key-0123456789";

let proxy: Awaited<ReturnType<typeof getPlatformProxy<Env>>> | undefined;

export async function setup(): Promise<Env> {
  proxy ??= await getPlatformProxy<Env>({ configPath: "wrangler.jsonc", persist: false });
  const db = proxy.env.DB;
  const tables = ["test_photos", "ai_spend", "ai_usage", "tobuy", "staples", "items", "households", "d1_migrations"];
  for (const t of tables) await db.prepare(`DROP TABLE IF EXISTS ${t}`).run();
  for (const f of readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort()) {
    const sql = readFileSync(`migrations/${f}`, "utf8").replace(/--.*$/gm, "");
    for (const stmt of sql.split(";").map((s) => s.trim()).filter(Boolean)) await db.prepare(stmt).run();
  }
  await db.prepare("INSERT INTO households (name,key_hash) VALUES ('Cook',?),('Other',?)").bind(await hashKey(KEY), await hashKey(OTHER_KEY)).run();
  return proxy.env;
}

export async function teardown() {
  await proxy?.dispose();
  proxy = undefined;
}

/** A stand-in for Claude that returns canned answers and records what it was asked. */
export class FakeAi extends Ai {
  calls: string[] = [];
  photo: Awaited<ReturnType<Ai["readPhoto"]>> = { ok: true, data: { items: [], skipped: [], printedCount: null } };
  text: Awaited<ReturnType<Ai["readText"]>> = { ok: true, data: { items: [], skipped: [], printedCount: null } };
  idea: Awaited<ReturnType<Ai["ideas"]>> = { ok: true, data: { ready: [], missingOne: [] } };
  lastIdeasInput: { have: string[]; staples: string[] } | null = null;
  answer: Awaited<ReturnType<Ai["ask"]>> = { ok: true, data: { answer: "", matches: [] } };
  lastAsk: { kitchen: string; question: string } | null = null;
  recipeOut: Awaited<ReturnType<Ai["recipe"]>> = { ok: true, data: { ingredients: [] } };
  lastRecipe: { kitchen: string[]; text: string; image?: string } | null = null;
  cookOut: Awaited<ReturnType<Ai["cookWith"]>> = { ok: true, data: { dishes: [] } };
  lastCookWith: { listed: string; kitchen: string[] } | null = null;
  constructor() {
    super({} as Anthropic);
  }
  override async readPhoto(_img: string, mode: "receipt" | "item" | "shelf") {
    this.calls.push(`photo:${mode}`);
    return this.photo;
  }
  override async readText(t: string) {
    this.calls.push(`text:${t}`);
    return this.text;
  }
  override async ideas(have: string[], staples: string[]) {
    this.calls.push("ideas");
    this.lastIdeasInput = { have, staples };
    return this.idea;
  }
  override async ask(kitchen: string, question: string) {
    this.calls.push("ask");
    this.lastAsk = { kitchen, question };
    return this.answer;
  }
  override async recipe(kitchen: string[], text: string, image?: string) {
    this.calls.push("recipe");
    this.lastRecipe = { kitchen, text, image };
    return this.recipeOut;
  }
  override async cookWith(listed: string, kitchen: string[]) {
    this.calls.push("cookwith");
    this.lastCookWith = { listed, kitchen };
    return this.cookOut;
  }
}

export function client(env: Env, deps: Deps, key = KEY) {
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await handle(
      new Request(`http://local${path}`, {
        method,
        headers: { "x-cookbook-key": key, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      env,
      deps,
    );
    return { status: res.status, body: (await res.json()) as any };
  };
  return {
    get: (p: string) => call("GET", p),
    post: (p: string, b: unknown = {}) => call("POST", p, b),
    patch: (p: string, b: unknown) => call("PATCH", p, b),
    del: (p: string) => call("DELETE", p),
  };
}
