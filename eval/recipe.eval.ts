// Recipe check accuracy, run on the Claude subscription instead of the API (see eval/README.md).
//   STEP=prepare: writes one prompt file per case (the app's real prompt and kitchen list) to OUT/prompts/.
//   Claude Code helpers on the model under test answer each one into OUT/answers/<case>.<n>.json.
//   STEP=score:   scores the answers with the app's own have/low/missing rules and writes OUT/summary.md.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { test } from "vitest";
import { Ai, type RecipeOut } from "../src/ai";
import { checkRecipe, onHandList, type Kind, type Level, type Location } from "../src/logic";

const OUT = process.env.OUT ?? "eval/results/recipe";
const spec = JSON.parse(readFileSync("eval/cases/recipe.json", "utf8"));

type Row = [string, Location, Kind, Level | number];
function kitchen(id: string) {
  const k = spec.kitchens[id];
  const items = (k.items as Row[]).map(([name, location, kind, amt], n) => ({
    id: n + 1, name, location, kind,
    level: (kind === "level" ? amt : "full") as Level,
    count: kind === "count" ? (amt as number) : 1,
  }));
  const staples = (k.staples as string[]).map((name, n) => ({ id: n + 1, name }));
  const out = new Set(staples.filter((s) => k.outStaples.includes(s.name)).map((s) => s.id));
  return onHandList(items, staples, out);
}

/** The exact request the app would send, captured instead of sent. */
async function capture(names: string[], text: string, image?: string) {
  let params: any;
  const client = { messages: { parse: async (p: unknown) => { params = p; throw new Error("captured"); } } } as unknown as Anthropic;
  await new Ai(client).recipe(names, text, image).catch(() => {});
  return params;
}

async function prepare() {
  mkdirSync(join(OUT, "prompts"), { recursive: true });
  mkdirSync(join(OUT, "answers"), { recursive: true });
  for (const c of spec.cases) {
    const names = [...new Set(kitchen(c.kitchen).map((x) => x.name))];
    const p = await capture(names, c.text ?? "", c.image ? "IMAGE" : undefined);
    const userText = p.messages[0].content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("\n");
    const img = c.image ? resolve("eval/fixtures/recipes", c.image) : null;
    writeFileSync(join(OUT, "prompts", `${c.id}.md`), [
      "# SYSTEM PROMPT", p.system, "",
      "# USER MESSAGE", img ? `[The user message starts with this photo: ${img}]` : "", userText, "",
      "# OUTPUT", 'Reply with only JSON: {"ingredients":[{"name":"...","have":["..."],"similar":["..."]}]}', "",
    ].join("\n"));
  }
  console.log(`Wrote ${spec.cases.length} prompts to ${OUT}/prompts`);
}

const matches = (name: string, phrase: string) => (phrase.startsWith("^") ? name.startsWith(phrase.slice(1)) : name.includes(phrase));

function score() {
  const files = readdirSync(join(OUT, "answers")).filter((f) => f.endsWith(".json")).sort();
  let right = 0, total = 0, extras = 0, unreadable = 0;
  const lines: string[] = [];
  for (const f of files) {
    const id = f.replace(/\.\d+\.json$/, "").replace(/\.json$/, "");
    const c = spec.cases.find((x: any) => x.id === id);
    if (!c) continue;
    let out: RecipeOut;
    try {
      const raw = readFileSync(join(OUT, "answers", f), "utf8");
      out = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
    } catch {
      unreadable++;
      lines.push(`- ${f}: unreadable answer`);
      continue;
    }
    const got = checkRecipe(kitchen(c.kitchen), out.ingredients);
    const used = new Set<number>();
    const problems: string[] = [];
    if (c.expectEmpty) {
      total++;
      if (got.length === 0) right++;
      else problems.push(`should be empty, got ${got.map((g) => g.name).join(", ")}`);
    }
    for (const e of c.expect) {
      const k = got.findIndex((g, n) => !used.has(n) && e.match.some((m: string) => matches(g.name.toLowerCase(), m)) && !(e.not ?? []).some((w: string) => g.name.toLowerCase().includes(w)));
      if (e.status === "either") { if (k >= 0) used.add(k); continue; }
      total++;
      if (k < 0) { problems.push(`${e.match[0]}: not listed`); continue; }
      used.add(k);
      if (got[k].status === e.status) right++;
      else problems.push(`${got[k].name}: said ${got[k].status}, should be ${e.status}`);
    }
    got.forEach((g, n) => { if (!used.has(n)) { extras++; problems.push(`extra: ${g.name}`); } });
    for (const w of c.forbid ?? []) if (got.some((g) => g.name.toLowerCase().includes(w))) problems.push(`listed "${w}"`);
    lines.push(`- ${f}: ${problems.length ? problems.join("; ") : "all right"}`);
  }
  const summary = [
    `# Recipe check: ${right} of ${total} ingredients right (${((100 * right) / Math.max(total, 1)).toFixed(0)}%)`, "",
    `Answers: ${files.length}. Extra ingredients that weren't in the recipe: ${extras}. Unreadable answers: ${unreadable}.`, "",
    ...lines, "",
  ].join("\n");
  writeFileSync(join(OUT, "summary.md"), summary);
  console.log(summary);
}

test("recipe check", async () => {
  if (process.env.STEP === "score" || (!process.env.STEP && existsSync(join(OUT, "answers")) && readdirSync(join(OUT, "answers")).length)) score();
  else await prepare();
});
