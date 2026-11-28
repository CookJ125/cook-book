// The temporary "Test" tab: photos are stored for the AI accuracy test and never touch the kitchen.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { client, FakeAi, KEY, OTHER_KEY, setup, teardown } from "./helpers";
import { handle, type Env } from "../src/worker";

let env: Env;
let ai: FakeAi;
let api: ReturnType<typeof client>;
const JPEG = btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9));

beforeEach(async () => {
  env = await setup();
  ai = new FakeAi();
  api = client(env, { ai: () => ai });
});
afterAll(teardown);

describe("test photos", () => {
  it("saves photos without calling the AI or adding to the kitchen", async () => {
    expect((await api.post("/api/testphotos", { image: JPEG, kind: "shelf", note: "top shelf" })).status).toBe(200);
    await api.post("/api/testphotos", { image: JPEG, kind: "receipt" });
    const list = (await api.get("/api/testphotos")).body.photos;
    expect(list.map((p: any) => [p.kind, p.note, p.bytes])).toEqual([["shelf", "top shelf", 9], ["receipt", "", 9]]);
    expect(ai.calls).toEqual([]);
    const state = (await api.get("/api/state")).body;
    expect([state.items, state.tobuy]).toEqual([[], []]);
  });

  it("gives back the same JPEG bytes", async () => {
    const { id } = (await api.post("/api/testphotos", { image: JPEG, kind: "item" })).body;
    const res = await handle(new Request(`http://local/api/testphotos/${id}`, { headers: { "x-cookbook-key": KEY } }), env, { ai: () => ai });
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(btoa(String.fromCharCode(...new Uint8Array(await res.arrayBuffer())))).toBe(JPEG);
  });

  it("keeps each household's photos separate, and can delete", async () => {
    const { id } = (await api.post("/api/testphotos", { image: JPEG, kind: "item" })).body;
    const other = client(env, { ai: () => ai }, OTHER_KEY);
    expect((await other.get("/api/testphotos")).body.photos).toEqual([]);
    await other.del(`/api/testphotos/${id}`);
    expect((await api.get("/api/testphotos")).body.photos).toHaveLength(1);
    await api.del(`/api/testphotos/${id}`);
    expect((await api.get("/api/testphotos")).body.photos).toEqual([]);
  });

  it("rejects a bad kind or a missing photo", async () => {
    expect((await api.post("/api/testphotos", { image: JPEG, kind: "fridge" })).status).toBe(400);
    expect((await api.post("/api/testphotos", { kind: "item" })).status).toBe(400);
  });
});
