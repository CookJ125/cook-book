// Scoring for the model comparison. An item counts as found when the model's name
// contains every word of one of the answer key's phrases (case-insensitive).

export interface Expect {
  label: string;
  match: string[];
  location: string | string[];
  count?: number | [number, number];
}
export interface Got {
  name: string;
  location: string;
  kind: string;
  count: number;
}
export interface ItemScore {
  expected: number;
  found: number;
  extras: number; // items the model listed that aren't in the key
  nonFood: number; // of those, things the key says to leave out (paper towels, soap)
  locationRight: number;
  countChecked: number;
  countRight: number;
  missed: string[];
  extraNames: string[];
  wrongLocation: string[];
  wrongCount: string[];
}

const norm = (s: string) => ` ${s.toLowerCase().replace(/[^a-z0-9%]+/g, " ").trim()} `;
const has = (name: string, phrase: string) => norm(phrase).trim().split(" ").every((w) => norm(name).includes(w));

export function scoreItems(expect: Expect[], got: Got[], exclude: string[] = []): ItemScore {
  const used = new Set<number>();
  const s: ItemScore = { expected: expect.length, found: 0, extras: 0, nonFood: 0, locationRight: 0, countChecked: 0, countRight: 0, missed: [], extraNames: [], wrongLocation: [], wrongCount: [] };
  for (const e of expect) {
    // Prefer the most specific phrase first, so "chicken noodle" claims the soup before "chicken" claims anything.
    let idx = -1;
    for (const phrase of e.match) {
      idx = got.findIndex((g, i) => !used.has(i) && has(g.name, phrase));
      if (idx >= 0) break;
    }
    if (idx < 0) {
      s.missed.push(e.label);
      continue;
    }
    used.add(idx);
    s.found++;
    const g = got[idx];
    const locs = Array.isArray(e.location) ? e.location : [e.location];
    if (locs.includes(g.location)) s.locationRight++;
    else s.wrongLocation.push(`${e.label}: said ${g.location}`);
    if (e.count !== undefined) {
      s.countChecked++;
      const [lo, hi] = Array.isArray(e.count) ? e.count : [e.count, e.count];
      const n = g.kind === "count" ? g.count : 1;
      if (n >= lo && n <= hi) s.countRight++;
      else s.wrongCount.push(`${e.label}: said ${n}`);
    }
  }
  got.forEach((g, i) => {
    if (used.has(i)) return;
    s.extras++;
    s.extraNames.push(g.name);
    if (exclude.some((x) => has(g.name, x))) s.nonFood++;
  });
  return s;
}

export interface IdeasOut {
  ready: { dish: string; uses: string[] }[];
  missingOne: { dish: string; uses: string[]; missing: string }[];
}
export interface IdeasRuleScore {
  ready: number;
  missingOne: number;
  usesTotal: number;
  usesCopied: number; // "uses" entries copied exactly from her lists (or salt/pepper/water/oil)
  missingReallyMissing: number;
  readyInRange: boolean; // 6 to 10, as the prompt asks
}

export function scoreIdeasRules(out: IdeasOut, have: string[], staples: string[]): IdeasRuleScore {
  const lists = new Set([...have, ...staples, "salt", "pepper", "water", "oil", "cooking oil"].map((x) => x.toLowerCase()));
  const uses = [...out.ready.flatMap((d) => d.uses), ...out.missingOne.flatMap((d) => d.uses)];
  return {
    ready: out.ready.length,
    missingOne: out.missingOne.length,
    usesTotal: uses.length,
    usesCopied: uses.filter((u) => lists.has(u.toLowerCase())).length,
    missingReallyMissing: out.missingOne.filter((d) => !lists.has(d.missing.toLowerCase())).length,
    readyInRange: out.ready.length >= 6 && out.ready.length <= 10,
  };
}
