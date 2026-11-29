// What Claude does for Cookbook: read a photo, read typed or spoken text, suggest
// kinds of dishes, answer "do I have…?", and check a recipe. Each returns plain data; nothing here writes.
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import type { Usage } from "./spend";

// Sonnet: matched Opus on mom's receipts and items at half the cost (model test, 2026-11-28).
const MODEL = "claude-sonnet-5-5";
// Answering "do I have…?" and checking a recipe's ingredients from her own list is easy and frequent, so it uses the small, cheap model.
const ASK_MODEL = "claude-haiku-5-5";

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

const AskOut = z.object({
  answer: z.string().describe("What to say back, in one or two short spoken sentences"),
  matches: z.array(z.string()).describe("Exact names from the kitchen list that the answer is about"),
});
export type AskOut = z.infer<typeof AskOut>;

const RecipeOut = z.object({
  ingredients: z.array(
    z.object({
      name: z.string().describe("The ingredient's plain name, without amounts, e.g. 'All-purpose flour'"),
      have: z.array(z.string()).describe("Exact names from the kitchen list that are this ingredient"),
      similar: z.array(z.string()).describe("Exact names from the kitchen list that are close but not the same, only when have is empty"),
    }),
  ),
});
export type RecipeOut = z.infer<typeof RecipeOut>;

const CookWithOut = z.object({
  dishes: z.array(
    z.object({
      dish: z.string().describe("A kind of dish, by name only, e.g. 'Chicken fried rice'"),
      uses: z.array(z.string()).describe("Which of the foods she listed this dish uses, in her words"),
      also: z.array(
        z.object({
          name: z.string().describe("Another key ingredient the dish needs, plain name, no amounts"),
          have: z.array(z.string()).describe("Exact names from the kitchen list that are this ingredient"),
        }),
      ).describe("Other key ingredients beyond what she listed, at most 3"),
    }),
  ),
});
export type CookWithOut = z.infer<typeof CookWithOut>;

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
    model = MODEL,
  ): Promise<AiResult<T>> {
    const res = await this.client.messages.parse({
      model,
      max_tokens: maxTokens,
      system,
      messages: [{ role: "user", content }],
      output_config: { effort, format: zodOutputFormat(schema) },
    });
    const usage = {
      input: res.usage.input_tokens + (res.usage.cache_read_input_tokens ?? 0) + (res.usage.cache_creation_input_tokens ?? 0),
      output: res.usage.output_tokens,
      model,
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

  /** Kinds of dishes built around foods she names, never recipes. */
  cookWith(listed: string, kitchen: string[]): Promise<AiResult<CookWithOut>> {
    const list = kitchen.length ? kitchen.map((x) => `- ${x}`).join("\n") : "(empty)";
    return this.run(
      CookWithOut,
      `You help a home cook who plans her own meals. She names some foods she wants to use up or cook with, typed or spoken (expect typos and dictation mistakes). Suggest dishes built around them. She is not comfortable with technology.

Suggest KINDS of dishes, by name only, like "Chicken stir-fry", "Tacos", "Beef and broccoli". Never write recipes, steps, or amounts.

Rules:
- 5 to 8 dishes. Each must use at least one food she named; prefer dishes that use several of them together. Lead with the dishes that use the most of her foods.
- uses: the foods she named that the dish uses, in plain words with dictation slips fixed ("chicken thighs", "broccoli").
- also: the other key ingredients the dish needs, at most 3, the things it can't be made without. Skip salt, pepper, water and cooking oil. Prefer dishes whose other ingredients are on her kitchen list.
- have: for each "also" ingredient, every name on her kitchen list that IS that ingredient, copied exactly. Match loosely on wording ("onion" = "Yellow onion", "cheese" = "Shredded cheddar"), but a different food or form doesn't count ("chicken broth" is not "Chicken breast"). Empty when the list has none.
- Prefer everyday family dishes. Vary them: not five kinds of sandwich.
- If she named no foods at all, return an empty list.`,
      [{ type: "text", text: `Kitchen list:\n${list}\n\n<foods>${listed}</foods>` }],
      "low",
      3000,
      ASK_MODEL,
    );
  }

  /** "Do I have any eggs?", answered only from her kitchen list. */
  ask(kitchen: string, question: string): Promise<AiResult<AskOut>> {
    return this.run(
      AskOut,
      `You answer questions about what is in one family's kitchen, using only the kitchen list you are given. The person asking is not comfortable with technology. Their question may be typed or spoken, so expect typos and dictation mistakes.

Rules:
- Use only the kitchen list. Never guess about food that is not on it.
- Match loosely: singular and plural, brand names, other words for the same food ("franks" = hot dogs), and obvious dictation slips ("pepper only" = pepperoni).
- A general word covers every specific item: "cheese" includes "Shredded cheddar" and "String cheese". Mention each one.
- Counted items show a number: say the number, with a natural word like cans or packs when it's obvious ("3 cans of black beans"). When she asks how many of a general thing, also give the total. Other items show how full they are: Full, Half, or Low. An item marked Gone has run out, so she does NOT have it.
- Say where each thing is: pantry, fridge, freezer, or leftovers.
- Before you say she has none, say the question's words out loud in your head: a dictation slip can look nothing like the food it sounds like ("cream a wheat" = Cream of Wheat). If it sounds like something on the list, answer about that.
- If nothing matches, say plainly that she doesn't have any. If something close but different is on the list, mention it ("No brown rice, but you have white rice in the pantry").
- If the question isn't about her kitchen, say you can only answer about what's in her kitchen.
- Answer in one or two short, friendly sentences, as a person would say it out loud. No lists, no markdown.
- matches: the exact names from the list that your answer is about, including Gone ones you mention.`,
      [{ type: "text", text: `Kitchen list (name | where | amount):\n${kitchen || "(empty)"}\n\n<question>${question}</question>` }],
      "low",
      1000,
      ASK_MODEL,
    );
  }

  /** A recipe's ingredients (typed, spoken, or a photo of the recipe), each matched to her kitchen list. */
  recipe(kitchen: string[], text: string, jpegBase64?: string): Promise<AiResult<RecipeOut>> {
    const list = kitchen.length ? kitchen.map((x) => `- ${x}`).join("\n") : "(empty)";
    const content: Anthropic.ContentBlockParam[] = [];
    if (jpegBase64) content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpegBase64 } });
    content.push({
      type: "text",
      text: `Kitchen list:\n${list}\n\n${jpegBase64 ? "The recipe is in the photo." : ""}${text ? `<recipe>${text}</recipe>` : ""}`,
    });
    return this.run(
      RecipeOut,
      `You help a home cook check whether she has what a recipe needs. She gives you the recipe's ingredients, typed, spoken (expect typos and dictation mistakes), or as a photo of a recipe card or page. You match each one to her kitchen list. She is not comfortable with technology.

Rules:
- ingredients: each ingredient the recipe needs, once, in the recipe's order. Split combined lines ("salt and pepper" is two). Leave out water, and leave out anything that isn't an ingredient (steps, oven temperatures, serving notes). If she wrote only food names, those are the ingredients.
- name: the plain name, with words that matter for buying it ("Brown sugar", "Chicken broth", "Shredded mozzarella"), but no amounts, sizes or prep words ("2 cups flour, sifted" is "Flour"; "3 cloves garlic, minced" is "Garlic"). Fix dictation slips ("cream a wheat" is "Cream of Wheat").
- have: every name on her kitchen list that IS this ingredient, copied exactly. Match loosely on wording: singular and plural, brand names, size or prep words ("large eggs" = "Eggs", "unsalted butter" = "Butter", "boneless chicken breasts" = "Chicken breast"). A general recipe word is covered by any specific kind she has ("cheese" = "Shredded cheddar"; "pasta" = "Spaghetti"; "onion" = "Yellow onion").
- But a recipe that names a specific kind is NOT covered by a different kind or a different form: "brown sugar" is not "Sugar", "buttermilk" is not "Milk", "chicken broth" is not "Chicken breast", "fresh basil" is not "Dried basil", "diced tomatoes" is not "Tomato sauce", "heavy cream" is not "Sour cream". Put those in similar instead.
- similar: only when have is empty, names from the list she might use instead, copied exactly. Leave it empty when nothing is close.
- Never put a name in have or similar that isn't on the kitchen list. If the list has nothing for an ingredient, both are empty.
- If there's no recipe or no ingredients at all, return an empty list.`,
      content,
      "low",
      3000,
      ASK_MODEL,
    );
  }
}
