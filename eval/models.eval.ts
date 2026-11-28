// Runs the same inputs through Opus, Sonnet and Haiku using CookBook's real prompts (src/ai.ts),
// and scores accuracy, speed and cost. See eval/README.md for how to run it.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { test } from "vitest";
import { z } from "zod";
import { Ai, type AiResult } from "../src/ai";
import { scoreIdeasRules, scoreItems, type Expect, type Got, type IdeasOut } from "./score";

const MODELS = (process.env.MODELS ?? "claude-opus-5-5,claude-sonnet-5-5,claude-haiku-5-5").split(",");
// US$ per million tokens (input, output). Thinking tokens bill as output.
const PRICE: Record<string, [number, number]> = {
  "claude-opus-5-5": [4, 20],
  "claude-sonnet-5-5": [2, 10],
  "claude-haiku-5-5": [0.1, 0.5],
};
const REPEATS = Number(process.env.REPEATS ?? "2");
const PARALLEL = Number(process.env.PARALLEL ?? "4");
const ONLY = process.env.ONLY?.split(","); // e.g. ONLY=receipt,text
const JUDGE = "claude-opus-5-5";
const HERE = "eval";
// Hard spending stop in US$, counting every call including the judge. No new calls start once it's reached.
const BUDGET = Number(process.env.BUDGET ?? "8");
let spent = 0;
const charge = (model: string, input: number, output: number) => {
  const [pin, pout] = PRICE[model] ?? [0, 0];
  const cost = (input * pin + output * pout) / 1e6;
  spent += cost;
  return cost;
};

type Feature = "receipt" | "item" | "shelf" | "text" | "ideas";
interface Case {
  id: string;
  feature: Feature;
  source: "sample" | "mom";
  run: (ai: Ai) => Promise<AiResult<unknown>>;
  expect?: Expect[];
  exclude?: string[];
  ideas?: { have: string[]; staples: string[] };
  note?: string;
}
interface Row {
  feature: Feature;
  source: string;
  caseId: string;
  model: string;
  repeat: number;
  ok: boolean;
  error?: string;
  ms: number;
  inputTokens: number;
  outputTokens: number;
  cost: number;
  output?: unknown;
  score?: unknown;
}

// The key comes from ANTHROPIC_API_KEY, or from .dev.vars (wrangler's local secrets file) if that's where it lives.
if (!process.env.ANTHROPIC_API_KEY && existsSync(".dev.vars")) {
  const m = readFileSync(".dev.vars", "utf8").match(/^ANTHROPIC_API_KEY\s*=\s*"?([^"\r\n]+)"?/m);
  if (m) process.env.ANTHROPIC_API_KEY = m[1];
}
const client = new Anthropic({ maxRetries: 3, timeout: 180_000 });

/** An Ai that sends to `model` and records time and tokens for each call. */
function aiFor(model: string, log: { ms: number; input: number; output: number }[]) {
  const wrapped = {
    messages: {
      parse: async (params: Parameters<Anthropic["messages"]["parse"]>[0], opts?: Anthropic.RequestOptions) => {
        const t = performance.now();
        const res = await client.messages.parse({ ...params, model }, opts);
        const u = res.usage;
        log.push({ ms: performance.now() - t, input: u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), output: u.output_tokens });
        return res;
      },
    },
  };
  return new Ai(wrapped as unknown as Anthropic);
}

const readJson = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const b64 = (p: string) => readFileSync(p).toString("base64");

function loadCases(): Case[] {
  const cases: Case[] = [];
  for (const c of readJson(`${HERE}/cases/receipts.json`).cases) {
    const file = c.file ? c.file : `${HERE}/fixtures/receipts/${c.id}.jpg`;
    const img = b64(file);
    cases.push({ id: c.id, feature: "receipt", source: "sample", expect: c.expect, exclude: c.exclude, run: (ai) => ai.readPhoto(img, "receipt") });
  }
  for (const c of readJson(`${HERE}/cases/text.json`).cases)
    cases.push({ id: c.id, feature: "text", source: "sample", expect: c.expect, exclude: c.exclude, run: (ai) => ai.readText(c.text) });
  for (const c of readJson(`${HERE}/cases/ideas.json`).cases)
    cases.push({ id: c.id, feature: "ideas", source: "sample", ideas: c, run: (ai) => ai.ideas(c.have, c.staples) });
  // Photos (sample photos and mom's), labelled in cases/photos.json. Unlabelled ones still run; their output is saved for review.
  const labels: Record<string, { expect?: Expect[]; exclude?: string[]; kind?: Feature; skip?: boolean; note?: string }> =
    existsSync(`${HERE}/cases/photos.json`) ? readJson(`${HERE}/cases/photos.json`).photos : {};
  for (const dir of ["sample", "mom"] as const) {
    const root = `${HERE}/fixtures/photos/${dir}`;
    if (!existsSync(root)) continue;
    for (const f of readdirSync(root).filter((f) => f.endsWith(".jpg")).sort()) {
      const id = `${dir}/${f.replace(/\.jpg$/, "")}`;
      const l = labels[id] ?? {};
      if (l.skip) continue;
      const kind = (l.kind ?? f.split("-")[0]) as Feature; // file names start with receipt-, shelf- or item-
      if (!["receipt", "item", "shelf"].includes(kind)) continue;
      const img = b64(join(root, f));
      cases.push({ id, feature: kind, source: dir, expect: l.expect, exclude: l.exclude, note: l.note, run: (ai) => ai.readPhoto(img, kind as "receipt" | "item" | "shelf") });
    }
  }
  return ONLY ? cases.filter((c) => ONLY.includes(c.feature) || ONLY.includes(c.source)) : cases;
}

const Verdicts = z.object({
  dishes: z.array(z.object({ dish: z.string(), ok: z.boolean(), why: z.string() })),
});

/** A second opinion on meal ideas: can each dish really be made from her lists? The judge doesn't know which model wrote them. */
async function judgeIdeas(out: IdeasOut, have: string[], staples: string[]) {
  const list = [...have, ...staples].map((x) => `- ${x}`).join("\n");
  const dishes = [
    ...out.ready.map((d) => `- READY: ${d.dish} (uses: ${d.uses.join(", ")})`),
    ...out.missingOne.map((d) => `- MISSING ONE: ${d.dish} (uses: ${d.uses.join(", ")}; missing: ${d.missing})`),
  ].join("\n");
  const res = await client.messages.parse({
    model: JUDGE,
    max_tokens: 6000,
    output_config: { effort: "medium", format: zodOutputFormat(Verdicts) },
    messages: [{
      role: "user",
      content: `A home cook has only these foods, plus salt, pepper, water and cooking oil:\n${list}\n\nAn app suggested these dishes. For each one, answer ok=true only if:\n- READY: a typical home cook could make a recognizable version of this dish with ONLY the foods above (every core ingredient present).\n- MISSING ONE: the single "missing" item really is not in the list, and adding just that one item would let her make it.\nBe strict about core ingredients (tacos need tortillas or shells; a sandwich needs bread). Keep "why" to a few words.\n\n${dishes}`,
    }],
  });
  charge(JUDGE, res.usage.input_tokens, res.usage.output_tokens);
  return res.parsed_output?.dishes ?? [];
}

async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) await fn(items[i++]);
  }));
}

test("compare models", async () => {
  const cases = loadCases();
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const outDir = `${HERE}/results/${stamp}`;
  mkdirSync(outDir, { recursive: true });
  const jobs = cases.flatMap((c) => MODELS.flatMap((model) => Array.from({ length: REPEATS }, (_, repeat) => ({ c, model, repeat }))));
  console.log(`${cases.length} cases x ${MODELS.length} models x ${REPEATS} = ${jobs.length} calls`);
  const rows: Row[] = [];
  let done = 0;
  let skipped = 0;

  await pool(jobs, PARALLEL, async ({ c, model, repeat }) => {
    if (spent >= BUDGET) {
      skipped++;
      return;
    }
    const log: { ms: number; input: number; output: number }[] = [];
    const row: Row = { feature: c.feature, source: c.source, caseId: c.id, model, repeat, ok: false, ms: 0, inputTokens: 0, outputTokens: 0, cost: 0 };
    try {
      const res = await c.run(aiFor(model, log));
      row.ok = res.ok;
      if (res.ok) row.output = res.data;
      else row.error = res.reason;
    } catch (e) {
      row.error = e instanceof Anthropic.APIError ? `API ${e.status}: ${e.message}` : String(e);
    }
    for (const l of log) {
      row.ms += l.ms;
      row.inputTokens += l.input;
      row.outputTokens += l.output;
    }
    row.cost = charge(model, row.inputTokens, row.outputTokens);

    if (row.ok && c.expect) {
      const items = (row.output as { items: Got[] }).items;
      row.score = scoreItems(c.expect, items, c.exclude);
    }
    if (row.ok && c.ideas && spent < BUDGET) {
      const out = row.output as IdeasOut;
      const rules = scoreIdeasRules(out, c.ideas.have, c.ideas.staples);
      let verdicts: { dish: string; ok: boolean; why: string }[] = [];
      try {
        verdicts = await judgeIdeas(out, c.ideas.have, c.ideas.staples);
      } catch (e) {
        console.warn("judge failed", c.id, model, String(e));
      }
      row.score = { ...rules, judged: verdicts.length, judgedOk: verdicts.filter((v) => v.ok).length, verdicts };
    }
    rows.push(row);
    done++;
    if (done % 10 === 0 || done === jobs.length) console.log(`${done}/${jobs.length}`);
  });

  rows.sort((a, b) => a.feature.localeCompare(b.feature) || a.caseId.localeCompare(b.caseId) || MODELS.indexOf(a.model) - MODELS.indexOf(b.model) || a.repeat - b.repeat);
  writeFileSync(`${outDir}/results.json`, JSON.stringify({ models: MODELS, repeats: REPEATS, rows }, null, 2));
  const summary = `${summarize(rows)}\n\nTotal spent, including the judge: $${spent.toFixed(2)} (limit $${BUDGET}).${skipped ? ` Stopped at the limit: ${skipped} calls skipped.` : ""}`;
  writeFileSync(`${outDir}/summary.md`, summary);
  console.log(`\n${summary}\nSaved to ${outDir}`);
});

// ---------- summary ----------

const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : "–");
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : 0;
};
const p90 = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.ceil(0.9 * s.length) - 1)] : 0;
};

function summarize(rows: Row[]): string {
  const out: string[] = ["# CookBook model comparison", ""];
  const features: Feature[] = ["receipt", "shelf", "item", "text", "ideas"];
  for (const f of features) {
    for (const source of ["sample", "mom"]) {
      const fr = rows.filter((r) => r.feature === f && r.source === source);
      if (!fr.length) continue;
      out.push(`## ${f} (${source === "mom" ? "mom's photos" : "sample inputs"})`, "");
      if (f === "ideas") out.push("| Model | Dishes judged makeable | Uses copied from her lists | Missing item really missing | 6-10 ready | Failed calls | Median s | p90 s | Avg cost/call |", "|---|---|---|---|---|---|---|---|---|");
      else out.push("| Model | Items found (recall) | Listed items that were right (precision) | Right place | Right count | Non-food slips | Failed calls | Median s | p90 s | Avg cost/call |", "|---|---|---|---|---|---|---|---|---|---|");
      for (const model of MODELS) {
        const mr = fr.filter((r) => r.model === model);
        if (!mr.length) continue;
        const failed = mr.filter((r) => !r.ok).length;
        const times = mr.filter((r) => r.ms > 0).map((r) => r.ms / 1000);
        const cost = mr.reduce((a, r) => a + r.cost, 0) / mr.length;
        const tail = `${failed}/${mr.length} | ${median(times).toFixed(1)} | ${p90(times).toFixed(1)} | $${cost.toFixed(4)} |`;
        if (f === "ideas") {
          const s = mr.map((r) => r.score as any).filter(Boolean);
          const sum = (k: string) => s.reduce((a, x) => a + (typeof x[k] === "boolean" ? Number(x[k]) : x[k]), 0);
          out.push(`| ${model} | ${pct(sum("judgedOk"), sum("judged"))} | ${pct(sum("usesCopied"), sum("usesTotal"))} | ${pct(sum("missingReallyMissing"), sum("missingOne"))} | ${pct(sum("readyInRange"), s.length)} | ${tail}`);
        } else {
          const s = mr.map((r) => r.score as any).filter(Boolean);
          if (!s.length) {
            out.push(`| ${model} | not labelled yet | | | | | ${tail}`);
            continue;
          }
          const sum = (k: string) => s.reduce((a, x) => a + x[k], 0);
          const listed = sum("found") + sum("extras");
          out.push(`| ${model} | ${pct(sum("found"), sum("expected"))} | ${pct(sum("found"), listed)} | ${pct(sum("locationRight"), sum("found"))} | ${pct(sum("countRight"), sum("countChecked"))} | ${sum("nonFood")} | ${tail}`);
        }
      }
      out.push("");
    }
  }
  out.push("## Per model, all calls", "", "| Model | Calls | Total cost | Avg cost/call | Median s |", "|---|---|---|---|---|");
  for (const model of MODELS) {
    const mr = rows.filter((r) => r.model === model);
    const total = mr.reduce((a, r) => a + r.cost, 0);
    out.push(`| ${model} | ${mr.length} | $${total.toFixed(3)} | $${(total / (mr.length || 1)).toFixed(4)} | ${median(mr.map((r) => r.ms / 1000)).toFixed(1)} |`);
  }
  out.push("", "Precision counts every extra item as wrong, including real items the answer key left out, so read the extras in results.json before trusting a low number on shelf photos.");
  return out.join("\n");
}
