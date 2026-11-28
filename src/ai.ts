// The three things Claude does for Cookbook: read a photo, read typed or spoken
// text, and suggest kinds of dishes. Each returns plain data; nothing here writes.
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import type { Usage } from "./spend";

const MODEL = "claude-opus-5-5";

const ItemsOut = z.object({
  items: z.array(
    z.object({
      name: z.string().describe("Plain everyday name, e.g. 'Whole milk', 'Black beans'"),
      location: z.enum(["pantry", "fridge", "freezer", "leftovers"]),
      kind: z.enum(["level", "count"]),
      level: z.enum(["full", "half", "low"]).describe("How full it looks. 'full' when unopened or you can't tell."),
      count: z.number().int().describe("How many, for kind 'count'. 1 for kind 'level'."),
    }),
  ),
  skipped: z.array(z.string()).describe("Receipts only: purchased lines left out because they aren't food or drink. Empty otherwise."),
  printedCount: z.number().int().nullable().describe("Receipts only: the item count printed on the receipt, or null."),
});
export type ItemsOut = z.infer<typeof ItemsOut>;

const IdeasOut = z.object({
  ready: z.array(z.object({ dish: z.string(), uses: z.array(z.string()) })),
  missingOne: z.array(z.object({ dish: z.string(), uses: z.array(z.string()), missing: z.string() })),
});
export type IdeasOut = z.infer<typeof IdeasOut>;

const ITEM_RULES = `Rules for each item:
- name: the plain name a home cook would use. Expand store abbreviations ("GV WHL MLK GAL" -> "Whole milk"). No brands unless the brand is the product's usual name. No sizes or prices.
- location: where it is usually kept at home: pantry, fridge, freezer, or leftovers (only for cooked food saved from a meal).
- kind: "count" when there are several separate units worth counting (3 cans of soup, 2 boxes of pasta). Otherwise "level" (a jug of milk, a bag of rice, a carton of eggs).
- count: the number of units for "count"; 1 for "level".
- level: "full" for anything new or unopened. Only use "half" or "low" when you can see a partly used container.
- Merge duplicate lines into one item with the right count.
- Leave out anything that isn't food or drink (bags, tax, coupons, paper towels, soap), and totals or store info.`;

export type AiResult<T> = ({ ok: true; data: T } | { ok: false; reason: "refused" | "unreadable" }) & { usage?: Usage };

export class Ai {
  constructor(private client: Anthropic) {}

  static fromKey(apiKey: string) {
    return new Ai(new Anthropic({ apiKey, maxRetries: 1, timeout: 60_000 }));
  }

  private async run<T>(
    schema: z.ZodType<T>,
    system: string,
    content: Anthropic.MessageParam["content"],
    effort: "low" | "medium",
    maxTokens: number,
  ): Promise<AiResult<T>> {
    const res = await this.client.messages.parse({
      model: MODEL,
      max_tokens: maxTokens,
      system,
      messages: [{ role: "user", content }],
      output_config: { effort, format: zodOutputFormat(schema) },
    });
    const usage = {
      input: res.usage.input_tokens + (res.usage.cache_read_input_tokens ?? 0) + (res.usage.cache_creation_input_tokens ?? 0),
      output: res.usage.output_tokens,
    };
    if (res.stop_reason === "refusal") return { ok: false, reason: "refused", usage };
    if (!res.parsed_output) return { ok: false, reason: "unreadable", usage };
    return { ok: true, data: res.parsed_output, usage };
  }

  /** A photo of a receipt, of one or a few items, or of a whole shelf, fridge or freezer. */
  readPhoto(jpegBase64: string, mode: "receipt" | "item" | "shelf"): Promise<AiResult<ItemsOut>> {
    const ask = {
      receipt: `This is a grocery receipt. List the food and drink items bought.
- Keep the receipt's order, top to bottom, so the family can check the list against the receipt line by line. A product bought on several lines is listed once, where it first appears, as kind "count" with the total.
- skipped: every purchased line you left out because it isn't food or drink (plain names like "Paper towels"), in receipt order. Not tax, totals, coupons, discounts or store info.
- printedCount: the number of items the receipt prints, like "ITEMS SOLD 12" or "# ITEMS 12". null if it prints none.`,
      item: "This is a photo of food at home. List each food or drink item you can see, with how many if there are several of the same thing.",
      shelf:
        "This is a photo of a whole pantry shelf, cupboard, fridge or freezer, taken to stock up a kitchen list. List every food and drink item you can identify, one entry per product, counting identical units (4 cans of the same soup = one entry, count 4). Estimate how full opened containers are. Set location from what the photo shows (a fridge photo is fridge). Leave out anything you can't identify; don't guess at hidden or blurry items.",
    }[mode];
    return this.run(
      ItemsOut,
      `You help a family keep track of the food in their house.\n\n${ITEM_RULES}\nIf the photo shows no food, return an empty list.${mode === "receipt" ? "" : "\nskipped is always empty and printedCount is always null for this photo."}`,
      [
        { type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpegBase64 } },
        { type: "text", text: ask },
      ],
      mode === "item" ? "low" : "medium",
      8000,
    );
  }

  /** Something typed or spoken, e.g. "two cans of black beans and a gallon of milk". */
  readText(text: string): Promise<AiResult<ItemsOut>> {
    return this.run(
      ItemsOut,
      `You help a family keep track of the food in their house. The person typed or said what they want to add. Split it into items.\n\n${ITEM_RULES}\nIf they say it's a leftover ("leftover chili"), use location leftovers.`,
      [{ type: "text", text: `<said>${text}</said>` }],
      "low",
      4000,
    );
  }

  /** Kinds of dishes, never recipes. */
  ideas(have: string[], staples: string[]): Promise<AiResult<IdeasOut>> {
    const list = (xs: string[]) => (xs.length ? xs.map((x) => `- ${x}`).join("\n") : "(none)");
    return this.run(
      IdeasOut,
      `You help a home cook who plans her own meals decide what she could make tonight without going to the store.

Suggest KINDS of dishes, by name only, like "Chicken stir-fry", "Tacos", "Breakfast for dinner", "Pasta with red sauce". Never write recipes, steps, or amounts.

- ready: 6 to 10 dishes she has every core ingredient for. "uses" lists the key ingredients, each copied exactly from her lists below.
- missingOne: up to 5 dishes she could make if she had one more thing. "uses" lists what she has (copied exactly), "missing" names the one thing she lacks.
- Assume she always has salt, pepper, water and cooking oil. Everything else must come from her lists.
- Prefer everyday family dishes. Vary them: not five kinds of sandwich.`,
      [{ type: "text", text: `In the house:\n${list(have)}\n\nAlways-have items (in stock):\n${list(staples)}` }],
      "low",
      4000,
    );
  }
}
