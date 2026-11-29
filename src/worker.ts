// HTTP entry point: checks the household key, then routes /api/* requests.
// Everything else is the app's static files (public/), served by Cloudflare.
import { Ai } from "./ai";
import { checkIdeas, checkRecipe, kitchenList, onHandList, parseItemsText } from "./logic";
import { capReached, capsFrom, recordSpend, type Usage } from "./spend";
import { BadInput, findHousehold, Store } from "./store";

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  ANTHROPIC_API_KEY?: string;
  AI_DAILY_CAP?: string; // AI calls per household per day (default 60)
  AI_DAILY_DOLLARS?: string; // estimated AI spend per day, all households (default 2)
  AI_MONTHLY_DOLLARS?: string; // estimated AI spend per calendar month, all households (default 15)
}

/** Lets tests swap in a fake AI. */
export interface Deps {
  ai: (env: Env) => Ai | null;
}

const realDeps: Deps = {
  ai: (env) => (env.ANTHROPIC_API_KEY ? Ai.fromKey(env.ANTHROPIC_API_KEY) : null),
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

const MAX_IMAGE_B64 = 6_000_000; // about 4.5 MB of JPEG; the app shrinks photos well below this

export async function handle(req: Request, env: Env, deps: Deps): Promise<Response> {
  const url = new URL(req.url);
  if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);

  const household = await findHousehold(env.DB, req.headers.get("x-cookbook-key") ?? "");
  if (household === null) return json({ error: "This link isn't set up. Ask James for the CookBook link." }, 401);
  const store = new Store(env.DB, household);

  const parts = url.pathname.slice(5).split("/").filter(Boolean); // after "/api/"
  const [resource, idPart, action] = parts;
  const id = idPart ? Number(idPart) : NaN;
  const body = async () => (req.method === "GET" ? {} : ((await req.json().catch(() => ({}))) as Record<string, unknown>));
  const m = req.method;

  try {
    if (resource === "state" && m === "GET") return json(await store.state());

    if (resource === "items") {
      if (!idPart && m === "POST") return json({ items: await store.addItems((await body()).items) });
      if (Number.isInteger(id)) {
        if (!action && m === "PATCH") return json({ item: await store.updateItem(id, await body()) });
        if (!action && m === "DELETE") return (await store.deleteItem(id), json({ ok: true }));
        if (action === "restore" && m === "POST") return (await store.restoreItem(id), json({ ok: true }));
      }
    }

    if (resource === "staples") {
      if (!idPart && m === "POST") return json({ staple: await store.addStaple(await body()) });
      if (Number.isInteger(id)) {
        if (!action && m === "PATCH") return json({ staple: await store.renameStaple(id, await body()) });
        if (!action && m === "DELETE") return (await store.softDelete("staples", id), json({ ok: true }));
        if (action === "restore" && m === "POST") return (await store.restore("staples", id), json({ ok: true }));
      }
    }

    if (resource === "tobuy") {
      if (!idPart && m === "POST") return json({ entry: await store.addToBuy(await body()) });
      if (Number.isInteger(id)) {
        if (!action && m === "PATCH") return json({ entry: await store.renameToBuy(id, await body()) });
        if (!action && m === "DELETE") return (await store.softDelete("tobuy", id), json({ ok: true }));
        if (action === "bought" && m === "POST") return json(await store.bought(id));
        if (action === "unbought" && m === "POST") return (await store.unbought(id, (await body()).before), json({ ok: true }));
        if (action === "restore" && m === "POST") return (await store.restore("tobuy", id), json({ ok: true }));
      }
    }

    if (resource === "read" && m === "POST") return await read(await body(), env, deps, store);
    if (resource === "ideas" && m === "POST") return await ideas(env, deps, store);
    if (resource === "ask" && m === "POST") return await ask(await body(), env, deps, store);
    if (resource === "recipe" && m === "POST") return await recipe(await body(), env, deps, store);
    if (resource === "cookwith" && m === "POST") return await cookWith(await body(), env, deps, store);
  } catch (e) {
    if (e instanceof BadInput) return json({ error: e.message }, 400);
    console.error(e);
    return json({ error: "Something went wrong. Try again." }, 500);
  }
  return json({ error: "not found" }, 404);
}

type Capped = { capped: "day" | "month" };

/** The AI, unless it's off or a safety cap has been reached. */
async function aiOrNull(env: Env, deps: Deps, store: Store): Promise<Ai | Capped | null> {
  const ai = deps.ai(env);
  if (!ai) return null;
  const spent = await capReached(env.DB, capsFrom(env));
  if (spent) return { capped: spent };
  if (!(await store.takeAiCall(Number(env.AI_DAILY_CAP ?? "60")))) return { capped: "day" };
  return ai;
}

async function record(env: Env, usage: Usage | undefined) {
  if (usage) await recordSpend(env.DB, usage);
}

// James chose the headline.
const cappedMessage = (c: Capped, what: string) =>
  c.capped === "month"
    ? `Why you usin' all my AI? ${what} paused until next month. Type things in for now, or ask James.`
    : `Why you usin' all my AI? ${what} done for today. Type things in for now, and try again tomorrow.`;
const NO_AI = "Reading photos isn't turned on yet. Type items in for now.";

/** Turn a photo or text into a list of items for the review screen. Nothing is saved here. */
async function read(b: Record<string, unknown>, env: Env, deps: Deps, store: Store): Promise<Response> {
  const text = typeof b.text === "string" ? b.text.trim().slice(0, 2000) : "";
  const image = typeof b.image === "string" ? b.image : "";
  const mode = b.mode === "receipt" || b.mode === "shelf" ? b.mode : "item";
  if (!text && !image) throw new BadInput("text or image is required");
  if (image.length > MAX_IMAGE_B64) throw new BadInput("That photo is too big.");

  const ai = await aiOrNull(env, deps, store);
  if (!(ai instanceof Ai)) {
    if (text) return json({ items: parseItemsText(text), note: null });
    return json({ error: ai === null ? NO_AI : cappedMessage(ai, "Photo reading is") }, 503);
  }
  try {
    const res = image ? await ai.readPhoto(image, mode) : await ai.readText(text);
    await record(env, res.usage);
    if (!res.ok) {
      if (text) return json({ items: parseItemsText(text), note: null });
      return json({ error: "CookBook couldn't read that photo. Try again with more light, or type the items." }, 422);
    }
    return json({ items: res.data.items, skipped: res.data.skipped ?? [], printedCount: res.data.printedCount ?? null, note: null });
  } catch (e) {
    console.error(e);
    if (text) return json({ items: parseItemsText(text), note: null });
    return json({ error: "CookBook couldn't read that photo right now. Try again in a minute." }, 502);
  }
}

async function ideas(env: Env, deps: Deps, store: Store): Promise<Response> {
  const { items, staples, tobuy } = await store.state();
  // Low still counts as having some; Gone and 0 don't. Leftovers are meals already, so they're left out.
  const have = items
    .filter((i) => i.location !== "leftovers" && (i.kind === "count" ? i.count > 0 : i.level !== "gone"))
    .map((i) => i.name);
  const outStaples = new Set(tobuy.filter((t) => t.staple_id !== null).map((t) => t.staple_id));
  const stocked = staples.filter((s) => !outStaples.has(s.id)).map((s) => s.name);
  if (have.length + stocked.length === 0) return json({ ready: [], missingOne: [], empty: true });

  const ai = await aiOrNull(env, deps, store);
  if (ai === null) return json({ error: "Meal ideas aren't turned on yet." }, 503);
  if (!(ai instanceof Ai)) return json({ error: cappedMessage(ai, "Meal ideas are") }, 503);
  try {
    const res = await ai.ideas(have, stocked);
    await record(env, res.usage);
    if (!res.ok) return json({ error: "CookBook couldn't come up with ideas. Try again." }, 502);
    return json(checkIdeas([...have, ...stocked, "salt", "pepper", "water", "oil"], res.data.ready, res.data.missingOne));
  } catch (e) {
    console.error(e);
    return json({ error: "CookBook couldn't come up with ideas right now. Try again in a minute." }, 502);
  }
}

/** "Do I have any eggs?" Answered only from her list; the items it's about come back so she can check. */
async function ask(b: Record<string, unknown>, env: Env, deps: Deps, store: Store): Promise<Response> {
  const question = typeof b.question === "string" ? b.question.trim().slice(0, 300) : "";
  if (!question) throw new BadInput("question is required");
  const { items } = await store.state();
  if (items.length === 0) return json({ answer: "Your kitchen list is empty, so I can't tell yet. Add some things first.", items: [] });

  const ai = await aiOrNull(env, deps, store);
  if (ai === null) return json({ error: "Asking isn't turned on yet. Use the search box on the Kitchen screen." }, 503);
  if (!(ai instanceof Ai)) return json({ error: cappedMessage(ai, "Asking is") }, 503);
  try {
    const res = await ai.ask(kitchenList(items), question);
    await record(env, res.usage);
    if (!res.ok) return json({ error: "CookBook couldn't answer that. Try asking another way." }, 502);
    const named = new Set(res.data.matches.map((n) => n.toLowerCase()));
    return json({ answer: res.data.answer, items: items.filter((i) => named.has(i.name.toLowerCase())) });
  } catch (e) {
    console.error(e);
    return json({ error: "CookBook couldn't answer right now. Try again in a minute." }, 502);
  }
}

/** A recipe's ingredients, sorted into have / low / don't have. Nothing is saved here. */
async function recipe(b: Record<string, unknown>, env: Env, deps: Deps, store: Store): Promise<Response> {
  const text = typeof b.text === "string" ? b.text.trim().slice(0, 3000) : "";
  const image = typeof b.image === "string" ? b.image : "";
  if (!text && !image) throw new BadInput("text or image is required");
  if (image.length > MAX_IMAGE_B64) throw new BadInput("That photo is too big.");
  const { items, staples, tobuy } = await store.state();
  const onHand = onHandList(items, staples, new Set(tobuy.filter((t) => t.staple_id !== null).map((t) => t.staple_id as number)));

  const ai = await aiOrNull(env, deps, store);
  if (ai === null) return json({ error: "Checking a recipe isn't turned on yet." }, 503);
  if (!(ai instanceof Ai)) return json({ error: cappedMessage(ai, "Checking recipes is") }, 503);
  try {
    const res = await ai.recipe([...new Set(onHand.map((x) => x.name))], text, image || undefined);
    await record(env, res.usage);
    if (!res.ok) return json({ error: image ? "CookBook couldn't read that recipe. Try a clearer photo, or type the ingredients." : "CookBook couldn't check that. Try again." }, 422);
    const ingredients = checkRecipe(onHand, res.data.ingredients);
    if (!ingredients.length)
      return json({ error: image ? "CookBook didn't find any ingredients in that photo. Try again, or type them." : "CookBook didn't find any ingredients. List them with commas." }, 422);
    return json({ ingredients });
  } catch (e) {
    console.error(e);
    return json({ error: "CookBook couldn't check that right now. Try again in a minute." }, 502);
  }
}

/** Dishes built around foods she names, each with the other key things it needs checked against her kitchen. */
async function cookWith(b: Record<string, unknown>, env: Env, deps: Deps, store: Store): Promise<Response> {
  const text = typeof b.text === "string" ? b.text.trim().slice(0, 1000) : "";
  if (!text) throw new BadInput("text is required");
  const { items, staples, tobuy } = await store.state();
  const onHand = onHandList(items, staples, new Set(tobuy.filter((t) => t.staple_id !== null).map((t) => t.staple_id as number)));

  const ai = await aiOrNull(env, deps, store);
  if (ai === null) return json({ error: "Meal ideas aren't turned on yet." }, 503);
  if (!(ai instanceof Ai)) return json({ error: cappedMessage(ai, "Meal ideas are") }, 503);
  try {
    const res = await ai.cookWith(text, [...new Set(onHand.map((x) => x.name))]);
    await record(env, res.usage);
    if (!res.ok) return json({ error: "CookBook couldn't come up with ideas. Try again." }, 502);
    const dishes = res.data.dishes
      .filter((d) => d.dish.trim() && d.uses.length)
      .map((d) => ({
        dish: d.dish.trim(),
        uses: d.uses,
        also: checkRecipe(onHand, d.also.slice(0, 3).map((a) => ({ name: a.name, have: a.have, similar: [] }))),
      }));
    if (!dishes.length) return json({ error: "CookBook didn't find any foods in that. List them with commas, like: chicken, rice, broccoli." }, 422);
    return json({ dishes });
  } catch (e) {
    console.error(e);
    return json({ error: "CookBook couldn't come up with ideas right now. Try again in a minute." }, 502);
  }
}

export default {
  fetch: (req: Request, env: Env) => handle(req, env, realDeps),
} satisfies ExportedHandler<Env>;
