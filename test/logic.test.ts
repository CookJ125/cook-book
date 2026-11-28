import { describe, expect, it } from "vitest";
import { checkIdeas, guessLocation, needsRestock, parseItemsText, sameFood, kitchenList } from "../src/logic";

describe("guessLocation", () => {
  it.each([
    ["Whole milk", "fridge"],
    ["Eggs", "fridge"],
    ["Frozen peas", "freezer"],
    ["Ice cream", "freezer"],
    ["Leftover chili", "leftovers"],
    ["Black beans", "pantry"],
    ["Rice", "pantry"],
    ["Peanut butter", "pantry"],
    ["Butter", "fridge"],
  ])("%s -> %s", (name, loc) => expect(guessLocation(name)).toBe(loc));
});

describe("needsRestock", () => {
  it("is true at Low and Gone, false at Full and Half", () => {
    expect(needsRestock({ kind: "level", level: "low", count: 1 })).toBe(true);
    expect(needsRestock({ kind: "level", level: "gone", count: 1 })).toBe(true);
    expect(needsRestock({ kind: "level", level: "half", count: 1 })).toBe(false);
  });
  it("is true for a counted item at 0", () => {
    expect(needsRestock({ kind: "count", level: "full", count: 0 })).toBe(true);
    expect(needsRestock({ kind: "count", level: "gone", count: 2 })).toBe(false);
  });
});

describe("parseItemsText", () => {
  it("splits a spoken list into items with counts", () => {
    expect(parseItemsText("2 cans of black beans, milk and a dozen eggs")).toEqual([
      { name: "Black beans", location: "pantry", kind: "count", count: 2 },
      { name: "Milk", location: "fridge", kind: "level", count: 1 },
      { name: "Eggs", location: "fridge", kind: "count", count: 12 },
    ]);
  });
  it("treats 'a bag of rice' as one level item", () => {
    expect(parseItemsText("a bag of rice")).toEqual([{ name: "Rice", location: "pantry", kind: "level", count: 1 }]);
  });
  it("ignores empty pieces", () => {
    expect(parseItemsText(" , and ,")).toEqual([]);
  });
});

describe("sameFood", () => {
  it("matches plurals and partial names", () => {
    expect(sameFood("tortillas", "Flour tortilla")).toBe(true);
    expect(sameFood("Eggs", "egg")).toBe(true);
    expect(sameFood("chicken", "rice")).toBe(false);
  });
});

describe("checkIdeas", () => {
  const have = ["Chicken thighs", "Rice", "Broccoli", "Soy sauce", "Tortillas"];
  it("keeps dishes whose ingredients are all in the house", () => {
    const r = checkIdeas(have, [{ dish: "Chicken stir-fry", uses: ["Chicken thighs", "Broccoli", "Rice", "Soy sauce"] }], []);
    expect(r.ready.map((d) => d.dish)).toEqual(["Chicken stir-fry"]);
  });
  it("moves a dish missing one ingredient to missingOne", () => {
    const r = checkIdeas(have, [{ dish: "Tacos", uses: ["Tortillas", "Ground beef"] }], []);
    expect(r.ready).toEqual([]);
    expect(r.missingOne).toEqual([{ dish: "Tacos", uses: ["Tortillas"], missing: "Ground beef" }]);
  });
  it("drops a dish missing two ingredients", () => {
    const r = checkIdeas(have, [{ dish: "Lasagna", uses: ["Noodles", "Ricotta", "Rice"] }], []);
    expect(r.ready).toEqual([]);
    expect(r.missingOne).toEqual([]);
  });
  it("drops a missingOne dish whose 'missing' item is actually in the house", () => {
    const r = checkIdeas(have, [], [{ dish: "Fried rice", uses: ["Rice"], missing: "Broccoli" }]);
    expect(r.missingOne).toEqual([]);
  });
});

describe("kitchenList", () => {
  it("writes one line per item with where it is and how much", () => {
    const base = { id: 1, updated_at: "" };
    expect(
      kitchenList([
        { ...base, name: "Whole milk", location: "fridge", kind: "level", level: "low", count: 1 },
        { ...base, name: "Black beans", location: "pantry", kind: "count", level: "full", count: 3 },
        { ...base, name: "Orange juice", location: "fridge", kind: "level", level: "gone", count: 1 },
        { ...base, name: "Tuna", location: "pantry", kind: "count", level: "full", count: 0 },
        { ...base, name: "Chili", location: "leftovers", kind: "level", level: "full", count: 1 },
      ]),
    ).toBe(
      ["Whole milk | fridge | Low", "Black beans | pantry | 3", "Orange juice | fridge | Gone", "Tuna | pantry | Gone", "Chili | leftovers | -"].join("\n"),
    );
  });
});
