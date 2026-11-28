// CookBook: the whole app in one file. No build step.
// Screens: home (the list), add, review, item, tobuy, ideas, settings.
"use strict";

// ---------- setup ----------

const KEY_STORE = "cookbook.key";
const SIZE_STORE = "cookbook.size";
const LOC = { pantry: "Pantry", fridge: "Fridge", freezer: "Freezer", leftovers: "Leftovers" };
const LEVELS = [["full", "Full"], ["half", "Half"], ["low", "Low"], ["gone", "Gone"]];
const SIZES = [[1, "A"], [1.15, "A+"], [1.3, "A++"], [1.5, "A+++"]];

function safeGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function safeSet(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } }

// The household key comes from the private link (?k=...). Keep it in the URL too,
// so "Add to Home Screen" saves a link that still works.
const params = new URLSearchParams(location.search);
const key = params.get("k") || safeGet(KEY_STORE) || "";
if (key) {
  safeSet(KEY_STORE, key);
  if (params.get("k") !== key) {
    params.set("k", key);
    history.replaceState(null, "", `${location.pathname}?${params}`);
  }
}

function applySize(s) { document.documentElement.style.setProperty("--scale", String(s)); }
applySize(Number(safeGet(SIZE_STORE)) || 1.15);

let state = { items: [], staples: [], tobuy: [] };
let view = { name: "home" };
let search = "";

// ---------- tiny helpers ----------

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid);
  return el;
}

async function api(method, path, body) {
  const res = await fetch(`/api/${path}`, {
    method,
    headers: { "x-cookbook-key": key, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Something went wrong. Try again.");
  return data;
}

async function refresh() {
  state = await api("GET", "state");
  render();
}

/** Run a change, then reload the list. Shows the error if it fails. */
async function act(fn) {
  try {
    await fn();
    await refresh();
  } catch (e) {
    toast(e.message);
    refresh().catch(() => {});
  }
}

let toastTimer;
function toast(text, undo) {
  const t = document.getElementById("toast");
  t.replaceChildren(h("span", {}, text), undo ? h("button", { onclick: () => { t.hidden = true; act(undo); } }, "Undo") : "");
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, undo ? 10000 : 5000);
}

function go(name, extra) {
  document.getElementById("toast").hidden = true;
  view = { name, ...extra };
  render();
  window.scrollTo(0, 0);
}

const back = (to = "home", label = "Back") => h("button", { class: "back", onclick: () => go(to) }, `‹ ${label}`);

// ---------- screens ----------

function render() {
  const app = document.getElementById("app");
  const screens = { home, add, typeIt, review, item, tobuy, ideas, settings, busy };
  app.replaceChildren(...[(screens[view.name] || home)()].flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false));
}

function title() {
  return h("h1", {}, "Cook", h("span", { class: "book" }, "Book"));
}

function home() {
  const toBuyCount = state.tobuy.length;
  const q = search.trim().toLowerCase();
  const shown = state.items.filter((i) => !q || i.name.toLowerCase().includes(q));
  const searchBox = h("input", {
    class: "search", type: "search", placeholder: "🔍 Find something", value: search, "aria-label": "Find something",
    oninput: (e) => { search = e.target.value; const pos = e.target.selectionStart; render(); const s = document.querySelector(".search"); s.focus(); s.setSelectionRange(pos, pos); },
  });
  return [
    h("div", { class: "topbar" }, title(), h("button", { class: "icon-btn", "aria-label": "Settings", onclick: () => go("settings") }, "⚙️")),
    h("div", { class: "row2" },
      h("button", { class: "big primary", onclick: () => go("add") }, h("span", { class: "emoji" }, "➕"), "Add food"),
      h("button", { class: "big soft", onclick: () => go("tobuy") }, h("span", { class: "emoji" }, "🛒"), "To buy", toBuyCount ? h("span", { class: "badge" }, toBuyCount) : ""),
    ),
    h("button", { class: "big", onclick: () => go("ideas") }, h("span", { class: "emoji" }, "🍳"), "What can I make?"),
    h("div", { style: "margin-top:14px" }, searchBox),
    Object.entries(LOC).map(([loc, label]) => {
      const list = shown.filter((i) => i.location === loc);
      if (q && list.length === 0) return null;
      return h("section", { class: "section" },
        h("h2", {}, label, h("small", {}, list.length ? `${list.length}` : "")),
        list.length ? list.map(itemRow) : h("div", { class: "empty" }, loc === "leftovers" ? "No leftovers." : "Nothing here yet."),
      );
    }),
    q && shown.length === 0 ? h("div", { class: "empty" }, `Nothing called "${search}".`) : null,
  ];
}

function itemRow(i) {
  const name = h("button", { class: "name", onclick: () => go("item", { id: i.id }) }, i.name, " ›");
  if (i.location === "leftovers") {
    return h("div", { class: "item leftover" }, name,
      h("button", { class: "big", style: "width:auto;min-height:52px", onclick: () => removeItem(i, "Finished") }, "Finished"));
  }
  return h("div", { class: "item" }, name, i.kind === "count" ? counter(i) : levels(i));
}

function levels(i) {
  return h("div", { class: "levels", role: "group", "aria-label": `How much ${i.name}` },
    LEVELS.map(([lv, label]) => h("button", {
      "data-level": lv, "aria-pressed": i.level === lv ? "true" : "false",
      onclick: () => { if (i.level !== lv) setItem(i, { level: lv }); },
    }, label)));
}

function counter(i) {
  return h("div", { class: "counter" },
    h("button", { "aria-label": `One less ${i.name}`, onclick: () => i.count > 0 && setItem(i, { count: i.count - 1 }) }, "−"),
    h("span", { class: `n${i.count === 0 ? " zero" : ""}` }, i.count),
    h("button", { "aria-label": `One more ${i.name}`, onclick: () => setItem(i, { count: i.count + 1 }) }, "+"),
  );
}

/** Change an item right away on screen, then save. Big jumps get an undo. */
function setItem(i, patch) {
  const before = { level: i.level, count: i.count };
  Object.assign(i, patch);
  render();
  act(() => api("PATCH", `items/${i.id}`, patch));
  if (patch.level === "gone" || patch.count === 0)
    toast(`${i.name} is on the To buy list`, () => api("PATCH", `items/${i.id}`, before));
}

function removeItem(i, verb = "Deleted") {
  state.items = state.items.filter((x) => x.id !== i.id);
  go("home");
  act(() => api("DELETE", `items/${i.id}`));
  toast(`${verb}: ${i.name}`, () => api("POST", `items/${i.id}/restore`));
}

// ----- add -----

function add() {
  const photo = (mode) => h("label", { class: "big primary" },
    h("span", { class: "emoji" }, mode === "receipt" ? "🧾" : "📷"),
    mode === "receipt" ? "Photo of a receipt" : "Photo of food",
    h("input", { type: "file", accept: "image/*", class: "sr", onchange: (e) => e.target.files[0] && readPhoto(e.target.files[0], mode) }));
  return [
    back(),
    h("h1", {}, "Add food"),
    h("div", { class: "stack" },
      photo("receipt"),
      photo("item"),
      h("button", { class: "big", onclick: () => go("typeIt") }, h("span", { class: "emoji" }, "✏️"), "Type or say it"),
      h("button", { class: "big", onclick: () => go("review", { items: [{ name: "", location: "leftovers", kind: "level", count: 1 }], focus: true }) },
        h("span", { class: "emoji" }, "🥡"), "Add leftovers"),
    ),
    h("p", { class: "hint" }, "You'll see everything before it's added, and you can fix anything."),
  ];
}

function typeIt() {
  const box = h("textarea", { class: "field", placeholder: "Like: milk, 2 cans of black beans, and a bag of rice", "aria-label": "What to add" }, view.text || "");
  setTimeout(() => box.focus(), 50);
  return [
    back("add"),
    h("h1", {}, "Type or say it"),
    h("p", { class: "hint" }, "To talk instead of type, tap the 🎤 microphone on the keyboard."),
    box,
    h("div", { class: "stack" },
      h("button", { class: "big primary", onclick: () => box.value.trim() && readText(box.value) }, "Next"),
    ),
  ];
}

function busy() {
  return h("div", { class: "busy" }, h("div", { class: "spinner" }), view.text || "One moment…");
}

async function readPhoto(file, mode) {
  go("busy", { text: mode === "receipt" ? "Reading the receipt…" : "Looking at the photo…" });
  try {
    const image = await shrink(file);
    const r = await api("POST", "read", { image, mode });
    if (!r.items.length) throw new Error(mode === "receipt" ? "CookBook didn't find any food on that receipt." : "CookBook didn't see any food in that photo.");
    go("review", { items: r.items });
  } catch (e) {
    go("add");
    toast(e.message);
  }
}

async function readText(text) {
  go("busy", { text: "Reading…" });
  try {
    const r = await api("POST", "read", { text });
    if (!r.items.length) throw new Error("CookBook didn't find anything to add.");
    go("review", { items: r.items });
  } catch (e) {
    go("typeIt", { text });
    toast(e.message);
  }
}

/** Make a photo small enough to send quickly: longest side 1600px, JPEG. */
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, fail) => {
      const im = new Image();
      im.onload = () => ok(im);
      im.onerror = () => fail(new Error("CookBook couldn't open that photo."));
      im.src = url;
    });
    const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * scale);
    c.height = Math.round(img.naturalHeight * scale);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.82).split(",")[1];
  } finally {
    URL.revokeObjectURL(url);
  }
}

function review() {
  const items = view.items;
  const rows = items.map((it, idx) => {
    const name = h("input", { class: "field", value: it.name, "aria-label": "Name", placeholder: "What is it?", oninput: (e) => { it.name = e.target.value; } });
    if (view.focus && idx === 0) setTimeout(() => name.focus(), 50);
    const where = h("select", { class: "field", "aria-label": "Where it goes", onchange: (e) => { it.location = e.target.value; render(); } },
      Object.entries(LOC).map(([v, l]) => h("option", { value: v, selected: it.location === v }, l)));
    const amount = it.location === "leftovers" ? h("span") : it.kind === "count"
      ? h("div", { class: "counter" },
          h("button", { "aria-label": "One less", onclick: () => { it.count = Math.max(1, it.count - 1); render(); } }, "−"),
          h("span", { class: "n" }, it.count),
          h("button", { "aria-label": "One more", onclick: () => { it.count += 1; render(); } }, "+"))
      : h("button", { class: "chip", onclick: () => { it.kind = "count"; it.count = Math.max(1, it.count || 1); render(); } }, "Count them");
    return h("div", { class: "review" },
      h("div", { class: "top" }, name, h("button", { class: "x", "aria-label": `Remove ${it.name}`, onclick: () => { items.splice(idx, 1); render(); } }, "✕")),
      h("div", { class: "bottom" }, where, amount));
  });
  const save = async () => {
    const ready = items.filter((i) => i.name.trim());
    if (!ready.length) return go("add");
    go("busy", { text: "Adding…" });
    try {
      const r = await api("POST", "items", { items: ready });
      await refresh();
      go("home");
      const ids = r.items.map((x) => x.id);
      toast(`Added ${ids.length} ${ids.length === 1 ? "thing" : "things"}`, () => Promise.all(ids.map((id) => api("DELETE", `items/${id}`))));
    } catch (e) {
      go("review", { items });
      toast(e.message);
    }
  };
  const n = items.length;
  return [
    back("add", "Cancel"),
    h("h1", {}, "Check these"),
    h("p", { class: "sub" }, "Fix any names, and tap ✕ on anything that's wrong."),
    rows,
    h("div", { class: "stack" },
      h("button", { class: "big", onclick: () => { items.push({ name: "", location: "pantry", kind: "level", count: 1 }); view.focus = false; render(); const f = document.querySelectorAll(".review .field"); f[f.length - 2]?.focus(); } }, "➕ Add another"),
      h("button", { class: "big primary", onclick: save, disabled: n === 0 }, n === 1 ? "Add it" : `Add these ${n}`),
    ),
  ];
}

// ----- one item -----

function item() {
  const i = state.items.find((x) => x.id === view.id);
  if (!i) return home();
  const name = h("input", { class: "field", value: i.name, "aria-label": "Name" });
  const saveName = () => { const v = name.value.trim(); if (v && v !== i.name) act(() => api("PATCH", `items/${i.id}`, { name: v })); };
  name.addEventListener("change", saveName);
  return [
    back("home", "Done"),
    h("h1", {}, i.name),
    h("label", { class: "lbl" }, "Name"), name,
    h("label", { class: "lbl" }, "Where is it?"),
    h("div", { class: "choices" }, Object.entries(LOC).map(([v, l]) =>
      h("button", { "aria-pressed": i.location === v ? "true" : "false", onclick: () => { i.location = v; render(); act(() => api("PATCH", `items/${i.id}`, { location: v })); } }, l))),
    i.location === "leftovers" ? null : [
      h("label", { class: "lbl" }, "How much is left?"),
      h("div", { class: "choices" },
        h("button", { "aria-pressed": i.kind === "level" ? "true" : "false", onclick: () => { i.kind = "level"; render(); act(() => api("PATCH", `items/${i.id}`, { kind: "level" })); } }, "Full / Half / Low"),
        h("button", { "aria-pressed": i.kind === "count" ? "true" : "false", onclick: () => { i.kind = "count"; render(); act(() => api("PATCH", `items/${i.id}`, { kind: "count" })); } }, "Count them")),
      h("div", { style: "margin-top:12px" }, i.kind === "count" ? counter(i) : levels(i)),
    ],
    h("div", { class: "stack", style: "margin-top:2rem" },
      h("button", { class: "big danger", onclick: () => removeItem(i) }, "🗑 Delete"),
    ),
  ];
}

// ----- to buy -----

function tobuy() {
  const input = h("input", { class: "field", placeholder: "Add something", "aria-label": "Add something to buy", enterkeyhint: "done" });
  const addTyped = () => { const v = input.value.trim(); if (v) act(() => api("POST", "tobuy", { name: v })); };
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") addTyped(); });
  const onList = new Set(state.tobuy.filter((t) => t.staple_id !== null).map((t) => t.staple_id));
  const offList = state.staples.filter((s) => !onList.has(s.id));
  return [
    back(),
    h("h1", {}, "To buy"),
    state.tobuy.length ? null : h("p", { class: "sub" }, "Nothing to buy. Things you mark Low or Gone show up here."),
    state.tobuy.map((t) => h("div", { class: "tobuy" },
      h("button", { class: "check", "aria-label": `Got ${t.name}`, onclick: () => gotIt(t) }, "✓"),
      h("span", { class: "name" }, t.name),
      h("button", { class: "del", "aria-label": `Take ${t.name} off the list`, onclick: () => {
        act(() => api("DELETE", `tobuy/${t.id}`));
        toast(`Took off: ${t.name}`, () => api("POST", `tobuy/${t.id}/restore`));
      } }, "✕"))),
    h("div", { class: "inline-add" }, input, h("button", { onclick: addTyped }, "Add")),
    offList.length ? [
      h("h2", {}, "Out of something you always have?"),
      h("p", { class: "hint" }, "Tap it to add it to the list."),
      h("div", { class: "chips" }, offList.map((s) => h("button", { class: "chip", onclick: () => act(() => api("POST", "tobuy", { name: s.name, staple_id: s.id })) }, s.name))),
    ] : null,
  ];
}

function gotIt(t) {
  state.tobuy = state.tobuy.filter((x) => x.id !== t.id);
  render();
  let result = null;
  act(async () => { result = await api("POST", `tobuy/${t.id}/bought`); });
  toast(`Got it: ${t.name}`, () => api("POST", `tobuy/${t.id}/unbought`, { before: result && result.before }));
}

// ----- meal ideas -----

function ideas() {
  if (!view.result && !view.loading && !view.error) loadIdeas();
  const outIds = new Set(state.tobuy.filter((t) => t.staple_id !== null).map((t) => t.staple_id));
  const stapleChips = state.staples.length ? [
    h("h2", {}, "Out of something?"),
    h("p", { class: "hint" }, "CookBook assumes you have these. Tap any you're out of, then tap Try again."),
    h("div", { class: "chips" }, state.staples.map((s) => {
      const out = outIds.has(s.id);
      return h("button", { class: `chip${out ? " out" : ""}`, "aria-pressed": out ? "true" : "false", onclick: () => toggleStaple(s, out) }, s.name);
    })),
  ] : null;
  const r = view.result;
  let body;
  if (view.loading) body = h("div", { class: "busy" }, h("div", { class: "spinner" }), "Thinking about what you have…");
  else if (view.error) body = h("div", { class: "error" }, view.error);
  else if (r && r.empty) body = h("p", { class: "sub" }, "Add some food first, and CookBook will suggest meals.");
  else if (r) body = [
    h("h2", {}, "You can make"),
    r.ready.length ? r.ready.map((d) => h("div", { class: "idea" }, h("div", { class: "dish" }, d.dish), h("div", { class: "uses" }, d.uses.join(", ")))) :
      h("p", { class: "sub" }, "Nothing with everything on hand. See below."),
    r.missingOne.length ? [
      h("h2", {}, "Missing just one thing"),
      r.missingOne.map((d) => h("div", { class: "idea" }, h("div", { class: "dish" }, d.dish), h("div", { class: "uses" }, d.uses.join(", ")), h("div", { class: "missing" }, `Need: ${d.missing}`))),
    ] : null,
  ];
  return [
    back(),
    h("h1", {}, "What can I make?"),
    body,
    stapleChips,
    h("div", { class: "stack", style: "margin-top:1.5rem" },
      h("button", { class: "big primary", disabled: view.loading, onclick: () => { view = { name: "ideas" }; render(); } }, "🔄 Try again")),
  ];
}

async function loadIdeas() {
  view.loading = true;
  try {
    const r = await api("POST", "ideas");
    if (view.name === "ideas") { view = { name: "ideas", result: r }; render(); }
  } catch (e) {
    if (view.name === "ideas") { view = { name: "ideas", error: e.message }; render(); }
  }
}

function toggleStaple(s, out) {
  const keep = view.result;
  const entry = state.tobuy.find((t) => t.staple_id === s.id);
  act(async () => {
    if (out && entry) await api("DELETE", `tobuy/${entry.id}`);
    else await api("POST", "tobuy", { name: s.name, staple_id: s.id });
    view = { name: "ideas", result: keep };
  });
  if (!out) toast(`${s.name} is on the To buy list`);
}

// ----- settings -----

function settings() {
  const size = Number(safeGet(SIZE_STORE)) || 1.15;
  const input = h("input", { class: "field", placeholder: "Like: eggs, butter, flour", "aria-label": "Add an always-have item", enterkeyhint: "done" });
  const addStaple = () => { const v = input.value.trim(); if (v) act(() => api("POST", "staples", { name: v })); };
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") addStaple(); });
  return [
    back(),
    h("h1", {}, "Settings"),
    h("h2", {}, "Text size"),
    h("div", { class: "sizes" }, SIZES.map(([s, label]) => h("button", {
      "aria-pressed": s === size ? "true" : "false", style: `font-size:${s}rem`,
      onclick: () => { safeSet(SIZE_STORE, String(s)); applySize(s); render(); },
    }, label))),
    h("h2", {}, "Things you always have"),
    h("p", { class: "hint" }, "CookBook assumes these are in the house when it suggests meals. When you run out, add it to To buy."),
    state.staples.map((s) => h("div", { class: "tobuy" },
      h("span", { class: "name" }, s.name),
      h("button", { class: "del", "aria-label": `Remove ${s.name}`, onclick: () => {
        act(() => api("DELETE", `staples/${s.id}`));
        toast(`Removed: ${s.name}`, () => api("POST", `staples/${s.id}/restore`));
      } }, "✕"))),
    h("div", { class: "inline-add" }, input, h("button", { onclick: addStaple }, "Add")),
  ];
}

// ---------- start ----------

if (!key) {
  document.getElementById("app").replaceChildren(title(), h("p", { class: "sub" }, "Open CookBook from the link James sent you."));
} else {
  refresh().catch((e) => {
    document.getElementById("app").replaceChildren(title(), h("div", { class: "error" }, e.message),
      h("button", { class: "big", onclick: () => location.reload() }, "Try again"));
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && ["home", "tobuy"].includes(view.name)) refresh().catch(() => {}); });
}
