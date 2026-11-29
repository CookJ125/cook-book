import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { client, FakeAi, OTHER_KEY, setup, teardown } from "./helpers";
import type { Env } from "../src/worker";

let env: Env;
let ai: FakeAi;
let api: ReturnType<typeof client>;

beforeEach(async () => {
  env = await setup();
  ai = new FakeAi();
  api = client(env, { ai: () => ai });
});
afterAll(teardown);

const addOne = async (item: Record<string, unknown>) => (await api.post("/api/items", { items: [item] })).body.items[0];

describe("access", () => {
  it("refuses a request without a known key", async () => {
    const bad = client(env, { ai: () => ai }, "not-a-real-key-at-all");
    expect((await bad.get("/api/state")).status).toBe(401);
  });
  it("keeps each household's items separate", async () => {
    await addOne({ name: "Rice" });
    const other = client(env, { ai: () => ai }, OTHER_KEY);
    expect((await other.get("/api/state")).body.items).toEqual([]);
    const mine = (await api.get("/api/state")).body.items;
    expect((await other.patch(`/api/items/${mine[0].id}`, { level: "gone" })).status).toBe(400);
  });
});

describe("items", () => {
  it("adds, guesses a location, and lists by name", async () => {
    await api.post("/api/items", { items: [{ name: "whole milk" }, { name: "Black beans", kind: "count", count: 3 }] });
    const { items } = (await api.get("/api/state")).body;
    expect(items.map((i: any) => [i.name, i.location, i.kind, i.count])).toEqual([
      ["Black beans", "pantry", "count", 3],
      ["Whole milk", "fridge", "level", 1],
    ]);
  });
  it("rejects a bad level", async () => {
    const it = await addOne({ name: "Rice" });
    expect((await api.patch(`/api/items/${it.id}`, { level: "empty" })).status).toBe(400);
  });
  it("deletes and restores (undo)", async () => {
    const it = await addOne({ name: "Rice" });
    await api.del(`/api/items/${it.id}`);
    expect((await api.get("/api/state")).body.items).toEqual([]);
    await api.post(`/api/items/${it.id}/restore`);
    expect((await api.get("/api/state")).body.items).toHaveLength(1);
  });
});

describe("to-buy list", () => {
  it("adds an item when it goes Low, and removes it when it's Full again", async () => {
    const it = await addOne({ name: "Milk" });
    await api.patch(`/api/items/${it.id}`, { level: "low" });
    expect((await api.get("/api/state")).body.tobuy.map((t: any) => t.name)).toEqual(["Milk"]);
    await api.patch(`/api/items/${it.id}`, { level: "gone" });
    expect((await api.get("/api/state")).body.tobuy).toHaveLength(1);
    await api.patch(`/api/items/${it.id}`, { level: "full" });
    expect((await api.get("/api/state")).body.tobuy).toEqual([]);
  });
  it("adds a counted item at 0", async () => {
    const it = await addOne({ name: "Soup", kind: "count", count: 1 });
    await api.patch(`/api/items/${it.id}`, { count: 0 });
    expect((await api.get("/api/state")).body.tobuy.map((t: any) => t.name)).toEqual(["Soup"]);
  });
  it("crossing off a bought item sets it back to Full, and undo puts both back", async () => {
    const it = await addOne({ name: "Milk" });
    await api.patch(`/api/items/${it.id}`, { level: "gone" });
    const entry = (await api.get("/api/state")).body.tobuy[0];
    const r = await api.post(`/api/tobuy/${entry.id}/bought`);
    expect(r.body.before.level).toBe("gone");
    let s = (await api.get("/api/state")).body;
    expect(s.tobuy).toEqual([]);
    expect(s.items[0].level).toBe("full");
    // undo
    await api.post(`/api/tobuy/${entry.id}/unbought`, { before: r.body.before });
    s = (await api.get("/api/state")).body;
    expect(s.items[0].level).toBe("gone");
    expect(s.tobuy).toHaveLength(1);
  });
  it("deleting an item removes its automatic to-buy entry", async () => {
    const it = await addOne({ name: "Milk", level: "low" });
    expect((await api.get("/api/state")).body.tobuy).toHaveLength(1);
    await api.del(`/api/items/${it.id}`);
    expect((await api.get("/api/state")).body.tobuy).toEqual([]);
  });
  it("renaming an item renames its to-buy entry", async () => {
    const it = await addOne({ name: "Milk", level: "low" });
    await api.patch(`/api/items/${it.id}`, { name: "2% milk" });
    expect((await api.get("/api/state")).body.tobuy[0].name).toBe("2% milk");
  });
  it("marking an always-have item as out adds it once", async () => {
    const s = (await api.post("/api/staples", { name: "eggs" })).body.staple;
    await api.post("/api/tobuy", { name: s.name, staple_id: s.id });
    await api.post("/api/tobuy", { name: s.name, staple_id: s.id });
    expect((await api.get("/api/state")).body.tobuy.map((t: any) => t.name)).toEqual(["Eggs"]);
  });
  it("takes free-typed entries", async () => {
    await api.post("/api/tobuy", { name: "birthday candles" });
    expect((await api.get("/api/state")).body.tobuy[0]).toMatchObject({ name: "Birthday candles", auto: 0 });
  });
});

describe("reading photos and text", () => {
  it("returns what the AI read without saving it", async () => {
    ai.photo = { ok: true, data: { items: [{ name: "Whole milk", location: "fridge", kind: "level", level: "full", count: 1 }], skipped: [], printedCount: null } };
    const r = await api.post("/api/read", { image: "aGVsbG8=", mode: "receipt" });
    expect(r.body.items).toHaveLength(1);
    expect(ai.calls).toEqual(["photo:receipt"]);
    expect((await api.get("/api/state")).body.items).toEqual([]);
  });
  it("passes through what a receipt left out and the item count printed on it", async () => {
    ai.photo = {
      ok: true,
      data: {
        items: [{ name: "Whole milk", location: "fridge", kind: "level", level: "full", count: 1 }],
        skipped: ["Paper towels"],
        printedCount: 2,
      },
    };
    const r = await api.post("/api/read", { image: "aGVsbG8=", mode: "receipt" });
    expect(r.body).toMatchObject({ skipped: ["Paper towels"], printedCount: 2 });
  });
  it("reads a shelf photo and keeps the guessed amounts when adding", async () => {
    ai.photo = {
      ok: true,
      data: {
        items: [
          { name: "Peanut butter", location: "pantry", kind: "level", level: "half", count: 1 },
          { name: "Black beans", location: "pantry", kind: "count", level: "full", count: 3 },
        ],
        skipped: [],
        printedCount: null,
      },
    };
    const r = await api.post("/api/read", { image: "aGVsbG8=", mode: "shelf" });
    expect(ai.calls).toEqual(["photo:shelf"]);
    await api.post("/api/items", { items: r.body.items });
    const items = (await api.get("/api/state")).body.items;
    expect(items.map((i: any) => [i.name, i.kind, i.level, i.count])).toEqual([
      ["Black beans", "count", "full", 3],
      ["Peanut butter", "level", "half", 1],
    ]);
  });
  it("falls back to simple splitting for text when AI is off", async () => {
    const off = client(env, { ai: () => null });
    const r = await off.post("/api/read", { text: "milk and 2 cans of beans" });
    expect(r.body.items.map((i: any) => i.name)).toEqual(["Milk", "Beans"]);
  });
  it("says photos aren't available when AI is off", async () => {
    const off = client(env, { ai: () => null });
    expect((await off.post("/api/read", { image: "aGVsbG8=" })).status).toBe(503);
  });
  it("stops calling the AI after the daily cap", async () => {
    env.AI_DAILY_CAP = "2";
    for (let i = 0; i < 3; i++) await api.post("/api/read", { text: "milk" });
    expect(ai.calls).toHaveLength(2);
    const r = await api.post("/api/read", { text: "milk" });
    expect(r.body.items[0].name).toBe("Milk"); // still works, without AI
    delete env.AI_DAILY_CAP;
  });
  it("falls back for text when the AI throws", async () => {
    ai.readText = async () => {
      throw new Error("network");
    };
    const r = await api.post("/api/read", { text: "rice" });
    expect(r.body.items[0].name).toBe("Rice");
  });
});

describe("spending caps", () => {
  // 100k input tokens at $4/M = $0.40 per call.
  const pricey = { ok: true as const, data: { items: [{ name: "Milk", location: "fridge" as const, kind: "level" as const, level: "full" as const, count: 1 }], skipped: [], printedCount: null }, usage: { input: 100_000, output: 0 } };
  it("records what each AI call costs", async () => {
    ai.photo = pricey;
    await api.post("/api/read", { image: "aGVsbG8=" });
    const row = await env.DB.prepare("SELECT calls, micro_usd FROM ai_spend").first<any>();
    expect(row).toEqual({ calls: 1, micro_usd: 400_000 });
  });
  it("stops photo reading for the day at the daily dollar cap, with James's message", async () => {
    env.AI_DAILY_DOLLARS = "1";
    ai.photo = pricey;
    for (let i = 0; i < 3; i++) expect((await api.post("/api/read", { image: "aGVsbG8=" })).status).toBe(200); // $1.20 spent
    const r = await api.post("/api/read", { image: "aGVsbG8=" });
    expect(r.status).toBe(503);
    expect(r.body.error).toMatch(/^Why you usin' all my AI\? Photo reading is done for today/);
    expect(ai.calls).toHaveLength(3);
    // typed lists still work without AI
    expect((await api.post("/api/read", { text: "milk" })).body.items[0].name).toBe("Milk");
    delete env.AI_DAILY_DOLLARS;
  });
  it("counts the whole month for the monthly cap", async () => {
    env.AI_MONTHLY_DOLLARS = "5";
    const day = new Date().toISOString().slice(0, 10);
    const earlier = `${day.slice(0, 7)}-00`; // sorts as this month, never today
    await env.DB.prepare("INSERT INTO ai_spend (day,calls,micro_usd) VALUES (?,10,5000000)").bind(earlier).run();
    await api.post("/api/items", { items: [{ name: "Chicken" }] });
    const r = await api.post("/api/ideas");
    expect(r.body.error).toMatch(/^Why you usin' all my AI\? Meal ideas are paused until next month/);
    expect(ai.calls).toEqual([]);
    delete env.AI_MONTHLY_DOLLARS;
  });
});

describe("meal ideas", () => {
  it("sends what's in the house, minus Gone, leftovers and staples marked out", async () => {
    await api.post("/api/items", {
      items: [
        { name: "Chicken" },
        { name: "Rice", level: "low" },
        { name: "Bread", level: "gone" },
        { name: "Leftover chili", location: "leftovers" },
      ],
    });
    const eggs = (await api.post("/api/staples", { name: "Eggs" })).body.staple;
    await api.post("/api/staples", { name: "Butter" });
    await api.post("/api/tobuy", { name: "Eggs", staple_id: eggs.id });
    await api.post("/api/ideas");
    expect(ai.lastIdeasInput).toEqual({ have: ["Chicken", "Rice"], staples: ["Butter"] });
  });
  it("filters out dishes that need things she doesn't have", async () => {
    await api.post("/api/items", { items: [{ name: "Chicken" }, { name: "Rice" }] });
    ai.idea = {
      ok: true,
      data: {
        ready: [
          { dish: "Chicken and rice", uses: ["Chicken", "Rice"] },
          { dish: "Chicken tacos", uses: ["Chicken", "Tortillas"] },
          { dish: "Lasagna", uses: ["Noodles", "Ricotta"] },
        ],
        missingOne: [],
      },
    };
    const r = (await api.post("/api/ideas")).body;
    expect(r.ready.map((d: any) => d.dish)).toEqual(["Chicken and rice"]);
    expect(r.missingOne).toEqual([{ dish: "Chicken tacos", uses: ["Chicken"], missing: "Tortillas" }]);
  });
  it("doesn't call the AI for an empty house", async () => {
    const r = (await api.post("/api/ideas")).body;
    expect(r.empty).toBe(true);
    expect(ai.calls).toEqual([]);
  });
});

describe("asking what's in the kitchen", () => {
  it("answers from her list and returns the items it's about", async () => {
    await api.post("/api/items", { items: [{ name: "Large eggs", level: "half" }, { name: "Black beans", kind: "count", count: 3 }] });
    ai.answer = { ok: true, data: { answer: "Yes, you have eggs in the fridge, about half left.", matches: ["Large eggs", "Duck eggs"] } };
    const r = await api.post("/api/ask", { question: "  do I have any eggs " });
    expect(r.status).toBe(200);
    expect(ai.lastAsk).toEqual({ kitchen: "Black beans | pantry | 3\nLarge eggs | fridge | Half", question: "do I have any eggs" });
    expect(r.body.answer).toBe("Yes, you have eggs in the fridge, about half left.");
    expect(r.body.items.map((i: any) => i.name)).toEqual(["Large eggs"]); // names not on her list are dropped
  });
  it("needs a question", async () => {
    expect((await api.post("/api/ask", { question: "  " })).status).toBe(400);
    expect(ai.calls).toEqual([]);
  });
  it("doesn't call the AI for an empty kitchen", async () => {
    const r = (await api.post("/api/ask", { question: "any milk?" })).body;
    expect(r.answer).toMatch(/list is empty/);
    expect(ai.calls).toEqual([]);
  });
  it("prices Haiku calls at Haiku rates", async () => {
    await api.post("/api/items", { items: [{ name: "Milk" }] });
    ai.answer = { ok: true, data: { answer: "Yes.", matches: [] }, usage: { input: 10_000, output: 100, model: "claude-haiku-5-5" } };
    await api.post("/api/ask", { question: "milk?" });
    expect((await env.DB.prepare("SELECT micro_usd FROM ai_spend").first<any>()).micro_usd).toBe(1050);
  });
  it("uses James's message when the AI is capped", async () => {
    env.AI_DAILY_CAP = "0";
    await api.post("/api/items", { items: [{ name: "Milk" }] });
    const r = await api.post("/api/ask", { question: "milk?" });
    expect(r.status).toBe(503);
    expect(r.body.error).toMatch(/^Why you usin' all my AI\? Asking is done for today/);
    delete env.AI_DAILY_CAP;
  });
});

describe("checking a recipe", () => {
  const ing = (name: string, have: string[] = [], similar: string[] = []) => ({ name, have, similar });

  it("sorts ingredients into have, low and missing from her real amounts", async () => {
    await api.post("/api/items", { items: [
      { name: "Flour", level: "half" }, { name: "Milk", level: "low" }, { name: "Large eggs", kind: "count", count: 0 },
      { name: "Sugar" },
    ] });
    const eggs = (await api.get("/api/state")).body.items.find((i: any) => i.name === "Large eggs");
    await api.patch(`/api/items/${eggs.id}`, { count: 0 });
    await api.post("/api/staples", { name: "Butter" });
    ai.recipeOut = { ok: true, data: { ingredients: [
      ing("Flour", ["Flour"]), ing("Milk", ["Milk"]), ing("Eggs", ["Large eggs"]), ing("Butter", ["Butter"]),
      ing("Brown sugar", [], ["Sugar"]), ing("Vanilla"), ing("Salt", ["Salt"]), ing("Made-up", ["Not on her list"]),
    ] } };
    const r = await api.post("/api/recipe", { text: "  2 cups flour, milk, 2 eggs, butter, brown sugar, vanilla, salt " });
    expect(r.status).toBe(200);
    expect(ai.lastRecipe!.text).toBe("2 cups flour, milk, 2 eggs, butter, brown sugar, vanilla, salt");
    // Basics are offered when her list doesn't have them.
    expect(ai.lastRecipe!.kitchen).toEqual(expect.arrayContaining(["Flour", "Butter", "Salt", "Black pepper", "Cooking oil"]));
    const by = Object.fromEntries(r.body.ingredients.map((i: any) => [i.name, i]));
    expect(by.Flour.status).toBe("have");
    expect(by.Flour.found[0]).toMatchObject({ name: "Flour", where: "Pantry", amount: "Half" });
    expect(by.Milk.status).toBe("low");
    expect(by.Eggs).toMatchObject({ status: "missing", ranOut: true });
    expect(by.Butter.status).toBe("have");
    expect(by["Brown sugar"]).toMatchObject({ status: "missing", similar: ["Sugar"], ranOut: false });
    expect(by.Vanilla.status).toBe("missing");
    expect(by.Salt.status).toBe("have");
    expect(by["Made-up"]).toMatchObject({ status: "missing", ranOut: false }); // a name not on her list never counts
  });

  it("counts an always-have item she marked out as missing", async () => {
    const { staple } = (await api.post("/api/staples", { name: "Eggs" })).body;
    await api.post("/api/tobuy", { name: "Eggs", staple_id: staple.id });
    ai.recipeOut = { ok: true, data: { ingredients: [ing("Eggs", ["Eggs"])] } };
    const r = await api.post("/api/recipe", { text: "eggs" });
    expect(r.body.ingredients[0]).toMatchObject({ status: "missing", ranOut: true });
  });

  it("doesn't add a basic her list already covers", async () => {
    await api.post("/api/items", { items: [{ name: "Olive oil", level: "gone" }, { name: "Kosher salt" }] });
    ai.recipeOut = { ok: true, data: { ingredients: [ing("Olive oil", ["Olive oil"])] } };
    await api.post("/api/recipe", { text: "olive oil" });
    expect(ai.lastRecipe!.kitchen).not.toContain("Cooking oil");
    expect(ai.lastRecipe!.kitchen).not.toContain("Salt");
    expect(ai.lastRecipe!.kitchen).toContain("Black pepper");
  });

  it("takes a photo instead of text", async () => {
    ai.recipeOut = { ok: true, data: { ingredients: [ing("Rice")] } };
    const r = await api.post("/api/recipe", { image: "abc" });
    expect(r.status).toBe(200);
    expect(ai.lastRecipe).toMatchObject({ text: "", image: "abc" });
  });

  it("needs text or a photo, and says so when nothing was found", async () => {
    expect((await api.post("/api/recipe", { text: " " })).status).toBe(400);
    expect(ai.calls).toEqual([]);
    const r = await api.post("/api/recipe", { text: "hello" });
    expect(r.status).toBe(422);
    expect(r.body.error).toMatch(/didn't find any ingredients/);
  });

  it("uses James's message when the AI is capped", async () => {
    env.AI_DAILY_CAP = "0";
    const r = await api.post("/api/recipe", { text: "flour" });
    expect(r.status).toBe(503);
    expect(r.body.error).toMatch(/^Why you usin' all my AI\? Checking recipes is done for today/);
    delete env.AI_DAILY_CAP;
  });
});

describe("ideas from foods she lists", () => {
  const dish = (name: string, uses: string[], also: [string, string[]][] = []) => ({ dish: name, uses, also: also.map(([n, have]) => ({ name: n, have })) });

  it("checks each dish's other key ingredients against her kitchen", async () => {
    await api.post("/api/items", { items: [{ name: "Long grain rice" }, { name: "Soy sauce", level: "low" }] });
    ai.cookOut = { ok: true, data: { dishes: [
      dish("Chicken fried rice", ["chicken", "broccoli"], [["Rice", ["Long grain rice"]], ["Soy sauce", ["Soy sauce"]], ["Eggs", []]]),
      dish("", ["chicken"]),
      dish("Nothing she named", []),
    ] } };
    const r = await api.post("/api/cookwith", { text: "  chicken, broccoli " });
    expect(r.status).toBe(200);
    expect(ai.lastCookWith!.listed).toBe("chicken, broccoli");
    expect(ai.lastCookWith!.kitchen).toEqual(expect.arrayContaining(["Long grain rice", "Salt"]));
    expect(r.body.dishes).toHaveLength(1);
    const [d] = r.body.dishes;
    expect(d.uses).toEqual(["chicken", "broccoli"]);
    expect(d.also.map((a: any) => [a.name, a.status])).toEqual([["Rice", "have"], ["Soy sauce", "low"], ["Eggs", "missing"]]);
  });

  it("needs text, and says so when no dishes came back", async () => {
    expect((await api.post("/api/cookwith", { text: " " })).status).toBe(400);
    expect(ai.calls).toEqual([]);
    const r = await api.post("/api/cookwith", { text: "hello" });
    expect(r.status).toBe(422);
  });

  it("uses James's message when the AI is capped", async () => {
    env.AI_DAILY_CAP = "0";
    const r = await api.post("/api/cookwith", { text: "chicken" });
    expect(r.status).toBe(503);
    expect(r.body.error).toMatch(/^Why you usin' all my AI\? Meal ideas are done for today/);
    delete env.AI_DAILY_CAP;
  });
});
