// Try the real AI on the live app. Use a test household's link, not the family's,
// because this adds a few items to that household.
//   node scripts/smoke-ai.mjs "https://cookbook.example.workers.dev/?k=TEST_KEY"
import { readFileSync } from "node:fs";

const link = new URL(process.argv[2] ?? "");
const key = link.searchParams.get("k");
const call = async (method, path, body) => {
  const res = await fetch(new URL(`/api/${path}`, link), {
    method,
    headers: { "x-cookbook-key": key, "content-type": "application/json" },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};
const show = (label, r) => console.log(`\n== ${label} (${r.status})\n${JSON.stringify(r.body, null, 2)}`);

show("typed text", await call("POST", "read", { text: "two cans of black beans, a gallon of milk and leftover chili" }));
const image = readFileSync(new URL("../test/fixtures/receipt.jpg", import.meta.url)).toString("base64");
const receipt = await call("POST", "read", { image, mode: "receipt" });
show("receipt photo", receipt);
if (receipt.status === 200 && receipt.body.items.length) {
  const state = await call("GET", "state");
  if (state.body.items.length === 0) await call("POST", "items", { items: receipt.body.items });
  await call("POST", "staples", { name: "Butter" });
  await call("POST", "staples", { name: "Onions" });
}
show("meal ideas", await call("POST", "ideas"));
