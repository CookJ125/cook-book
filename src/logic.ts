// Pure rules shared by the server: no database, no network.

export type Location = "pantry" | "fridge" | "freezer" | "leftovers";
export type Level = "full" | "half" | "low" | "gone";
export type Kind = "level" | "count";

export const LOCATIONS: Location[] = ["pantry", "fridge", "freezer", "leftovers"];
export const LEVELS: Level[] = ["full", "half", "low", "gone"];

export interface NewItem {
  name: string;
  location: Location;
  kind: Kind;
  count: number;
}

/** An item needs restocking when it is Low or Gone, or a counted item hits 0. */
export function needsRestock(item: { kind: Kind; level: Level; count: number }): boolean {
  if (item.kind === "count") return item.count <= 0;
  return item.level === "low" || item.level === "gone";
}

/** Tidy a name a person typed: trim, collapse spaces, capitalise the first letter. */
export function cleanName(name: string): string {
  const s = name.replace(/\s+/g, " ").trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const FREEZER = /\b(frozen|ice cream|popsicle|ice pops?|freezer|tater tots|fish sticks)\b/i;
const SHELF_STABLE = /\b(peanut|almond|nut|apple|cookie) butter\b|\b(evaporated|condensed|powdered|shelf.stable) milk\b|\bcream of\b|\bcanned\b/i;
const LEFTOVERS = /\bleftovers?\b/i;
const FRIDGE =
  /\b(milk|cream|creamer|cheese|yogh?urt|butter|eggs?|sour cream|cottage|lettuce|spinach|kale|salad|celery|carrots?|cucumbers?|broccoli|cauliflower|berries|strawberr(y|ies)|blueberr(y|ies)|grapes|lemons?|limes?|bell peppers?|zucchini|mushrooms?|green onions?|cilantro|parsley|herbs|tofu|hummus|salsa|juice|chicken|beef|pork|steak|turkey|ham|bacon|sausages?|hot dogs?|deli|lunch meat|fish|salmon|shrimp|ground|mayo(nnaise)?|ketchup|mustard|pickles|jam|jelly|tortillas?)\b/i;

/** Best guess at where an item lives. People can change it, so pantry is a safe default. */
export function guessLocation(name: string): Location {
  if (LEFTOVERS.test(name)) return "leftovers";
  if (FREEZER.test(name)) return "freezer";
  if (SHELF_STABLE.test(name)) return "pantry";
  if (FRIDGE.test(name)) return "fridge";
  return "pantry";
}

const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
  seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, dozen: 12,
};
const UNIT = /^(cans?|boxes|box|bags?|bottles?|jars?|packs?|packages?|cartons?|loaf|loaves|bunch(es)?|heads?|pounds?|lbs?|of)\s+/i;

/**
 * Split typed or spoken text into items without AI:
 * "2 cans of black beans, milk and a dozen eggs" -> three items.
 * Used when AI is unavailable, so it only needs to be good enough.
 */
export function parseItemsText(text: string): NewItem[] {
  return text
    .split(/,|;|\n|\band\b|\balso\b/i)
    .map((part) => part.trim().replace(/[.!?]+$/, ""))
    .filter(Boolean)
    .map((part) => {
      let rest = part.replace(/^(a|one)\s+dozen\b/i, "12").replace(/^half\s+a\s+dozen\b/i, "6");
      let count = 1;
      let counted = false;
      const m = rest.match(/^(\d+|[a-z]+)\s+/i);
      if (m) {
        const word = m[1].toLowerCase();
        const n = /^\d+$/.test(word) ? parseInt(word, 10) : NUMBER_WORDS[word];
        if (n !== undefined) {
          count = n;
          counted = n > 1 || /^\d+$/.test(word);
          rest = rest.slice(m[0].length);
        }
      }
      let hadUnit = false;
      while (UNIT.test(rest)) {
        rest = rest.replace(UNIT, "");
        hadUnit = true;
      }
      const name = cleanName(rest);
      const kind: Kind = counted && (hadUnit || count > 1) ? "count" : "level";
      return { name, location: guessLocation(name), kind, count: kind === "count" ? count : 1 };
    })
    .filter((i) => i.name.length > 0);
}

/** Loose match between an ingredient the AI named and something in the house. */
export function sameFood(a: string, b: string): boolean {
  const norm = (s: string) =>
    s.toLowerCase().replace(/[^a-z ]/g, "").replace(/\s+/g, " ").trim().replace(/(es|s)$/, "");
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return false;
  return x === y || x.includes(y) || y.includes(x);
}

export interface Idea {
  dish: string;
  uses: string[];
}
export interface MissingIdea extends Idea {
  missing: string;
}

/**
 * Keep only "ready" dishes whose key ingredients are all in the house,
 * and "missing one" dishes where exactly the named item is absent.
 * The AI is good at this but not perfect; this is the backstop.
 */
export function checkIdeas(
  have: string[],
  ready: Idea[],
  missingOne: MissingIdea[],
): { ready: Idea[]; missingOne: MissingIdea[] } {
  const inHouse = (food: string) => have.some((h) => sameFood(food, h));
  const okReady: Idea[] = [];
  const okMissing: MissingIdea[] = [...missingOne.filter((d) => !inHouse(d.missing) && d.uses.every(inHouse))];
  for (const d of ready) {
    const absent = d.uses.filter((u) => !inHouse(u));
    if (absent.length === 0) okReady.push(d);
    else if (absent.length === 1) okMissing.push({ ...d, uses: d.uses.filter(inHouse), missing: absent[0] });
  }
  return { ready: okReady, missingOne: okMissing };
}

/** The kitchen as plain lines ("name | where | amount") for the AI to answer questions from. */
export function kitchenList(items: { name: string; location: Location; kind: Kind; level: Level; count: number }[]): string {
  const amount = (i: (typeof items)[number]) => {
    if (i.location === "leftovers") return "-";
    if (i.kind === "count") return i.count > 0 ? String(i.count) : "Gone";
    return i.level[0].toUpperCase() + i.level.slice(1);
  };
  return items.map((i) => `${i.name} | ${i.location} | ${amount(i)}`).join("\n");
}

// ---------- recipe check ----------

type KitchenItem = { id: number; name: string; location: Location; kind: Kind; level: Level; count: number };

/** Something she could cook with: a kitchen item, an always-have item, or a basic every kitchen has. */
export interface OnHand {
  name: string;
  from: "item" | "staple" | "basic";
  item?: KitchenItem;
  out?: boolean; // an always-have item she marked as out (it's on To buy)
}

/** Assumed in every kitchen unless her list says otherwise, as meal ideas do. Water is left out by the AI. */
const BASICS: [string, RegExp][] = [
  ["Salt", /\bsalt\b/i],
  ["Black pepper", /\b(black pepper|peppercorns?)\b|^pepper$/i],
  ["Cooking oil", /\boil\b/i],
];

/** Everything the recipe check can match against. */
export function onHandList(items: KitchenItem[], staples: { id: number; name: string }[], outStapleIds: Set<number>): OnHand[] {
  const list: OnHand[] = [
    ...items.map((item) => ({ name: item.name, from: "item" as const, item })),
    ...staples.map((s) => ({ name: s.name, from: "staple" as const, out: outStapleIds.has(s.id) })),
  ];
  for (const [name, re] of BASICS) if (!list.some((x) => re.test(x.name))) list.push({ name, from: "basic" });
  return list;
}

export type RecipeStatus = "have" | "low" | "missing";
export interface CheckedIngredient {
  name: string;
  status: RecipeStatus;
  /** What she has for it: "Flour · Pantry · Half". For missing ones, what ran out. */
  found: { name: string; where: string; amount: string; itemId?: number }[];
  /** Missing only: close things she has, like "Milk" for buttermilk. */
  similar: string[];
  /** Ran out of it (it's on her list as Gone or 0, or an always-have item marked out). */
  ranOut: boolean;
}

const usable = (x: OnHand) => (x.from === "item" ? (x.item!.kind === "count" ? x.item!.count > 0 : x.item!.level !== "gone") : !x.out);
const isLow = (x: OnHand) => x.from === "item" && x.item!.location !== "leftovers" && x.item!.kind === "level" && x.item!.level === "low";

function describeOnHand(x: OnHand) {
  if (x.from === "basic") return { name: x.name, where: "Basics", amount: "" };
  if (x.from === "staple") return { name: x.name, where: "Always have", amount: x.out ? "Out" : "" };
  const i = x.item!;
  const where = i.location[0].toUpperCase() + i.location.slice(1);
  const amount = i.location === "leftovers" ? "" : i.kind === "count" ? (i.count > 0 ? String(i.count) : "Gone") : i.level[0].toUpperCase() + i.level.slice(1);
  return { name: i.name, where, amount, itemId: i.id };
}

/**
 * Decide have / low / missing from the AI's matches. The AI only says which names are the
 * same food; the amounts come from her list, so a Low or Gone item is never called "have".
 */
export function checkRecipe(onHand: OnHand[], matched: { name: string; have: string[]; similar: string[] }[]): CheckedIngredient[] {
  const byName = new Map<string, OnHand[]>();
  for (const x of onHand) byName.set(x.name.toLowerCase(), [...(byName.get(x.name.toLowerCase()) ?? []), x]);
  const lookup = (names: string[]) => [...new Set(names.map((n) => n.toLowerCase()))].flatMap((n) => byName.get(n) ?? []);
  const seen = new Set<string>();
  const out: CheckedIngredient[] = [];
  for (const m of matched) {
    const name = cleanName(m.name);
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    const hits = lookup(m.have);
    const ok = hits.filter(usable);
    const plenty = ok.filter((x) => !isLow(x));
    if (plenty.length) out.push({ name, status: "have", found: plenty.map(describeOnHand), similar: [], ranOut: false });
    else if (ok.length) out.push({ name, status: "low", found: ok.map(describeOnHand), similar: [], ranOut: false });
    else {
      const similar = lookup(m.similar).filter(usable).map((x) => x.name);
      out.push({ name, status: "missing", found: hits.map(describeOnHand), similar: [...new Set(similar)], ranOut: hits.length > 0 });
    }
  }
  return out;
}
