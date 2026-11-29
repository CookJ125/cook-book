// CookBook: the whole app in one file. No build step.
// Tabs: Kitchen (the list), Add, Ideas, To buy. Other screens: ask, recipe, cookWith, type, review, item, staples, busy.
"use strict";

// ---------- setup ----------

const KEY_STORE = "cookbook.key";
const SIZE_STORE = "cookbook.textsize";
const LOC = { fridge: "Fridge", pantry: "Pantry", freezer: "Freezer", leftovers: "Leftovers" };
const LEVELS = [["full", "Full"], ["half", "Half"], ["low", "Low"], ["gone", "Gone"]];
const SIZES = [17, 19, 22, 25, 28]; // px; 19 is the design's default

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

let textSize = SIZES.includes(Number(safeGet(SIZE_STORE))) ? Number(safeGet(SIZE_STORE)) : 19;
const applySize = () => document.documentElement.style.setProperty("--text-base", `${textSize}px`);
applySize();

let state = { items: [], staples: [], tobuy: [] };
let view = { name: "kitchen" };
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
  for (const kid of kids.flat(Infinity)) if (kid !== null && kid !== undefined && kid !== false) el.append(kid);
  return el;
}

// Line icons from the design (24x24, stroke).
const ICONS = {
  kitchen: '<path d="M4 10l8-6 8 6v10H4z"/><path d="M10 20v-6h4v6"/>',
  add: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
  ideas: '<path d="M4 13h16a8 8 0 0 1-16 0z"/><path d="M9 4c-1 2 1 3 0 5M14 4c-1 2 1 3 0 5"/>',
  tobuy: '<path d="M3 5h2l2 11h11l2-8H7"/><circle cx="9" cy="20" r="1.4"/><circle cx="17" cy="20" r="1.4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  keyboard: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h.01M11 10h.01M15 10h.01M7 14h10"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  bowl: '<path d="M4 12h16a8 8 0 0 1-16 0z"/><path d="M7 9h10"/>',
  recipe: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h3"/>',
  shelf: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 12h18"/><path d="M7 12V8h3v4M14 12V7h3v5M6 21v-5h4v5M14 21v-6h3v6"/>',
};
function icon(name, size = 26) {
  const wrap = document.createElement("span");
  wrap.style.display = "contents";
  wrap.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
  return wrap.firstChild;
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

const back = (to, label = "Back", extra) => h("button", { class: "back", onclick: () => go(to, extra) }, `‹ ${label}`);
const heading = (title, sub) => h("div", { class: "top" }, h("h1", {}, title), sub ? h("p", {}, sub) : null);
const wordmark = () => h("span", { class: "wordmark" }, h("span", { class: "cook" }, "Cook"), "Book");

// ---------- screens ----------

const TABS = [["kitchen", "Kitchen"], ["add", "Add"], ["ideas", "Ideas"], ["tobuy", "To buy"]];
const TAB_OF = { kitchen: "kitchen", ask: "kitchen", item: "kitchen", add: "add", typeIt: "add", review: "add", ideas: "ideas", recipe: "ideas", cookWith: "ideas", tobuy: "tobuy", staples: "tobuy" };

function render() {
  const screens = { kitchen, ask, recipe, cookWith, add, typeIt, review, item, tobuy, staples, ideas, busy };
  const app = document.getElementById("app");
  app.replaceChildren(...[(screens[view.name] || kitchen)()].flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false));
  renderTabs();
}

function renderTabs() {
  const nav = document.getElementById("tabs");
  nav.hidden = false;
  const current = TAB_OF[view.name];
  nav.replaceChildren(...TABS.map(([name, label]) => h("button", {
    "aria-current": current === name ? "page" : null,
    onclick: () => go(name),
  }, icon(name, 28), label, name === "tobuy" && state.tobuy.length ? h("span", { class: "badge", "aria-label": `${state.tobuy.length} things` }, state.tobuy.length) : null)));
}

function kitchen() {
  const q = search.trim().toLowerCase();
  const shown = state.items.filter((i) => !q || i.name.toLowerCase().includes(q));
  const input = h("input", {
    type: "search", placeholder: "Search", value: search, "aria-label": "Search your kitchen",
    oninput: (e) => {
      search = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const s = document.querySelector(".search input");
      s.focus();
      s.setSelectionRange(pos, pos);
    },
  });
  const n = state.items.length;
  const idx = SIZES.indexOf(textSize);
  const setSize = (i) => { textSize = SIZES[i]; safeSet(SIZE_STORE, String(textSize)); applySize(); render(); };
  return [
    heading("Kitchen", n === 1 ? "1 thing at home" : `${n} things at home`),
    q || n === 0 ? null : h("button", { class: "btn", onclick: () => go("ask") },
      h("span", { class: "ic" }, icon("mic")), h("span", {}, "Ask", h("small", {}, '"Do I have any eggs?"'))),
    h("label", { class: "search" }, icon("search", 20), input),
    q ? null : h("div", { class: "textsz card" }, "Text size", h("span", {},
      h("button", { "aria-label": "Smaller text", disabled: idx === 0, style: "font-size:.9rem", onclick: () => setSize(idx - 1) }, "A"),
      h("button", { "aria-label": "Bigger text", disabled: idx === SIZES.length - 1, style: "font-size:1.3rem", onclick: () => setSize(idx + 1) }, "A"))),
    n === 0 && !q ? h("div", { class: "card", style: "padding:14px;margin-top:12px" },
      h("p", { style: "margin:0 0 10px" }, "Nothing here yet. The quickest start: Add, then Photo of a shelf, one shelf at a time."),
      h("button", { class: "small-btn", onclick: () => go("add") }, "+ Add food")) : null,
    Object.entries(LOC).map(([loc, label]) => {
      const list = shown.filter((i) => i.location === loc);
      if (list.length === 0 && (q || n === 0 || loc !== "leftovers")) return null;
      return [h("h2", { class: "label" }, label), list.length ? list.map(itemCard) : h("div", { class: "empty" }, "No leftovers.")];
    }),
    q && shown.length === 0 ? h("div", { class: "empty", style: "margin-top:1rem" }, `Nothing called "${search}".`) : null,
  ];
}

function itemCard(i) {
  const name = h("button", { class: "name", onclick: () => go("item", { id: i.id }) }, i.name);
  if (i.location === "leftovers")
    return h("div", { class: "item card" }, h("div", { class: "n" }, name, h("button", { class: "small-btn", onclick: () => removeItem(i, "Finished") }, "Finished")));
  if (i.kind === "count") return h("div", { class: "item card" }, h("div", { class: "n" }, name, counter(i)));
  return h("div", { class: "item card" }, h("div", { class: "n" }, name), levels(i));
}

function levels(i) {
  return h("div", { class: "amt", role: "group", "aria-label": `How much ${i.name}` },
    LEVELS.map(([lv, label]) => h("button", {
      "data-level": lv, "aria-pressed": i.level === lv ? "true" : "false",
      onclick: () => { if (i.level !== lv) setItem(i, { level: lv }); },
    }, label)));
}

function counter(i) {
  return h("div", { class: "cnt" },
    h("button", { "aria-label": `One less ${i.name}`, onclick: () => i.count > 0 && setItem(i, { count: i.count - 1 }) }, "−"),
    h("b", { class: i.count === 0 ? "zero" : null }, i.count),
    h("button", { "aria-label": `One more ${i.name}`, onclick: () => setItem(i, { count: i.count + 1 }) }, "+"),
  );
}

/** Change an item right away on screen, then save. Running out gets an undo. */
function setItem(i, patch) {
  const before = { level: i.level, count: i.count };
  Object.assign(i, patch);
  render();
  act(() => api("PATCH", `items/${i.id}`, patch));
  if (patch.level === "gone" || patch.count === 0)
    toast(`${i.name} added to To buy`, () => api("PATCH", `items/${i.id}`, before));
}

function removeItem(i, verb = "Deleted") {
  state.items = state.items.filter((x) => x.id !== i.id);
  go("kitchen");
  act(() => api("DELETE", `items/${i.id}`));
  toast(`${verb}: ${i.name}`, () => api("POST", `items/${i.id}/restore`));
}

// ----- ask -----

function ask() {
  const box = h("input", { class: "field", type: "text", enterkeyhint: "send", placeholder: "Do I have any eggs?", "aria-label": "Your question", value: view.question || "" });
  const send = () => { const q = box.value.trim(); if (q) askIt(q); };
  box.addEventListener("keydown", (e) => { if (e.key === "Enter") send(); });
  if (!view.result && !view.loading) setTimeout(() => box.focus(), 50);
  const r = view.result;
  // Show the live items, so she can change an amount right here.
  const found = r ? r.items.map((x) => state.items.find((i) => i.id === x.id)).filter(Boolean) : [];
  return [
    back("kitchen"),
    heading("Ask", "Type, or tap the 🎤 microphone on the keyboard and talk."),
    box,
    h("button", { class: "btn primary center", style: "margin-top:12px", disabled: view.loading, onclick: send }, "Ask"),
    view.loading ? h("div", { class: "busy" }, h("div", { class: "spinner" }), "Looking…") : null,
    view.error ? h("div", { class: "error" }, view.error) : null,
    r ? [h("div", { class: "card answer" }, r.answer), found.map(itemCard)] : null,
  ];
}

async function askIt(question) {
  view = { name: "ask", question, loading: true };
  render();
  try {
    const r = await api("POST", "ask", { question });
    if (view.name === "ask") { view = { name: "ask", question, result: r }; render(); }
  } catch (e) {
    if (view.name === "ask") { view = { name: "ask", question, error: e.message }; render(); }
  }
}

// ----- add -----

function add() {
  const photo = (mode, cls, ic, title, sub) => h("label", { class: `btn ${cls}` },
    h("span", { class: "ic" }, icon(ic)), h("span", {}, title, h("small", {}, sub)), photoInput(mode));
  return [
    heading("Add food", "Pick the easiest way"),
    photo("receipt", "primary", "receipt", "Snap a receipt", "Adds everything you bought"),
    photo("shelf", "", "shelf", "Photo of a shelf", "A whole cupboard, fridge or freezer"),
    photo("item", "", "camera", "Take a photo", "Of one thing, or a few"),
    h("button", { class: "btn", onclick: () => go("typeIt") }, h("span", { class: "ic" }, icon("keyboard")), h("span", {}, "Type it", h("small", {}, '"2 cans of beans"'))),
    h("button", { class: "btn", onclick: () => go("typeIt", { say: true }) }, h("span", { class: "ic" }, icon("mic")), h("span", {}, "Say it", h("small", {}, "Talk, and it writes it down"))),
    h("button", { class: "btn", onclick: () => go("review", { items: [{ name: "", location: "leftovers", kind: "level", count: 1 }], focus: true }) },
      h("span", { class: "ic" }, icon("bowl")), h("span", {}, "Leftovers", h("small", {}, "Save what's left from a meal"))),
    h("p", { class: "hint" }, "You'll see everything before it's added, and you can fix anything."),
  ];
}

function typeIt() {
  const box = h("textarea", { class: "field", placeholder: "Like: milk, 2 cans of black beans, and a bag of rice", "aria-label": "What to add" }, view.text || "");
  setTimeout(() => box.focus(), 50);
  return [
    view.keep ? back("review", "Back to the list", view.keep) : back("add"),
    heading(view.say ? "Say it" : "Type it", view.say ? "Tap the 🎤 microphone on the keyboard, then talk." : "List everything, with commas or \"and\"."),
    box,
    h("button", { class: "btn primary center", style: "margin-top:12px", onclick: () => box.value.trim() && readText(box.value) }, "Next"),
  ];
}

function busy() {
  return h("div", { class: "busy" }, h("div", { class: "spinner" }), view.text || "One moment…");
}

/** A file picker for photos. Shelf photos allow picking several at once. keep: the review list to add to. */
function photoInput(mode, keep) {
  return h("input", {
    type: "file", accept: "image/*", class: "sr", multiple: mode === "shelf",
    onchange: (e) => e.target.files.length && readPhotos([...e.target.files], mode, keep),
  });
}

/** The review list being checked, so more can be added to it from another screen. */
const keepReview = () => ({ items: view.items, mode: view.mode, skipped: view.skipped, printedCount: view.printedCount });

/** Read one or more photos in turn, then show everything on one review screen. */
async function readPhotos(files, photoMode, keep) {
  const existing = keep ? keep.items : [];
  const mode = keep ? keep.mode : photoMode;
  const found = [...existing];
  let skipped = keep?.skipped || [];
  let printedCount = keep?.printedCount ?? null;
  let failed = 0;
  let lastError = "";
  for (let n = 0; n < files.length; n++) {
    const what = photoMode === "receipt" ? "Reading the receipt" : photoMode === "shelf" ? "Looking at the shelf" : "Looking at the photo";
    go("busy", { text: files.length > 1 ? `${what}… (photo ${n + 1} of ${files.length})` : `${what}…` });
    try {
      const r = await api("POST", "read", { image: await shrink(files[n], photoMode === "item" ? 1600 : 2000), mode: photoMode });
      found.push(...r.items);
      skipped = skipped.concat(r.skipped || []);
      if (typeof r.printedCount === "number") printedCount = r.printedCount;
      if (!r.items.length) failed++;
    } catch (e) {
      failed++;
      lastError = e.message;
    }
  }
  if (found.length === existing.length) {
    if (keep) go("review", keep);
    else go("add");
    toast(lastError || (photoMode === "receipt" ? "CookBook didn't find any food on that receipt." : "CookBook didn't see any food in that photo."));
    return;
  }
  go("review", { items: found, mode, skipped, printedCount });
  if (failed) toast(`CookBook couldn't read ${failed === 1 ? "one photo" : `${failed} photos`}. Try ${failed === 1 ? "it" : "them"} again with more light.`);
}

async function readText(text) {
  const { say, keep } = view;
  go("busy", { text: "Reading…" });
  try {
    const r = await api("POST", "read", { text });
    if (!r.items.length) throw new Error("CookBook didn't find anything to add.");
    go("review", keep ? { ...keep, items: [...keep.items, ...r.items] } : { items: r.items });
  } catch (e) {
    go("typeIt", { text, say, keep });
    toast(e.message);
  }
}

/** Make a photo small enough to send quickly: longest side maxSide px, JPEG. */
async function shrink(file, maxSide) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, fail) => {
      const im = new Image();
      im.onload = () => ok(im);
      im.onerror = () => fail(new Error("CookBook couldn't open that photo."));
      im.src = url;
    });
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * scale);
    c.height = Math.round(img.naturalHeight * scale);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.82).split(",")[1];
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Words that say how something is packed, not what it is. */
const FILLER = new Set(["a", "an", "the", "of", "and", "can", "jar", "bag", "box", "bottle", "carton", "pack", "package", "container", "tub", "loaf", "some", "small", "large", "big", "open", "opened"]);
const nameWords = (name) => name.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/)
  .map((w) => w.replace(/(ies)$/, "y").replace(/(ses|xes|ches|shes|oes)$/, (m) => m.slice(0, -2)).replace(/([^s])s$/, "$1"))
  .filter((w) => w && !FILLER.has(w));

/** Something already in her kitchen that looks like the same thing (all the words of one name are in the other). */
function alreadyHave(name) {
  const mine = nameWords(name);
  if (!mine.length) return null;
  const same = (a, b) => a.every((w) => b.includes(w));
  return state.items.find((i) => { const theirs = nameWords(i.name); return theirs.length && (same(mine, theirs) || same(theirs, mine)); }) || null;
}

function review() {
  const items = view.items;
  // A shelf photo shows what's already there, so point out things she has listed already.
  if (view.mode === "shelf")
    for (const it of items)
      if (it.matchId === undefined) { const m = alreadyHave(it.name); it.matchId = m ? m.id : null; it.useSame = !!m; }
  const rows = items.map((it, idx) => {
    const name = h("input", { class: "field", value: it.name, "aria-label": "Name", placeholder: "What is it?", oninput: (e) => { it.name = e.target.value; } });
    if (view.focus && idx === items.length - 1) setTimeout(() => name.focus(), 50);
    const where = h("select", { class: "field", "aria-label": "Where it goes", onchange: (e) => { it.location = e.target.value; render(); } },
      Object.entries(LOC).map(([v, l]) => h("option", { value: v, selected: it.location === v }, l)));
    const amount = it.location === "leftovers" ? h("span") : it.kind === "count"
      ? h("div", { class: "cnt" },
          h("button", { "aria-label": "One less", onclick: () => { it.count = Math.max(1, it.count - 1); render(); } }, "−"),
          h("b", {}, it.count),
          h("button", { "aria-label": "One more", onclick: () => { it.count += 1; render(); } }, "+"))
      : h("button", { class: "small-btn", onclick: () => { it.kind = "count"; it.count = Math.max(1, it.count || 1); render(); } }, "Count them");
    const howFull = it.location === "leftovers" || it.kind === "count" ? null :
      h("div", { class: "amt amt3", role: "group", "aria-label": `How much ${it.name}` }, LEVELS.slice(0, 3).map(([lv, label]) => h("button", {
        "data-level": lv, "aria-pressed": (it.level || "full") === lv ? "true" : "false", onclick: () => { it.level = lv; render(); },
      }, label)));
    const match = it.matchId ? state.items.find((i) => i.id === it.matchId) : null;
    const dup = match ? h("div", { class: "dup-q" },
      h("div", { class: "dup-have" },
        h("span", {}, h("b", {}, "Already in your kitchen"), h("br"), match.name),
        h("span", { class: "dup-n" }, match.kind === "count" ? String(match.count) : (LEVELS.find(([lv]) => lv === match.level) || [, "Some"])[1],
          h("small", {}, `in your ${LOC[match.location].toLowerCase()}`))),
      h("div", { class: "dup-pick", role: "group", "aria-label": "Same one or new?" },
        h("button", { "aria-pressed": it.useSame ? "true" : "false", onclick: () => { it.useSame = true; render(); } }, "Same one"),
        h("button", { "aria-pressed": it.useSame ? "false" : "true", onclick: () => { it.useSame = false; render(); } }, "Add as new")),
      it.useSame ? h("small", {}, "It won't be added twice. CookBook just updates how much is left.") : null) : null;
    return h("div", { class: match ? "review card dup" : "review card" },
      dup,
      h("div", { class: "r1" }, name, h("button", { class: "x", "aria-label": `Remove ${it.name || "this"}`, onclick: () => { items.splice(idx, 1); view.focus = false; render(); } }, "✕")),
      h("div", { class: "r2" }, where, amount),
      howFull);
  });
  const isSame = (i) => i.matchId && i.useSame && state.items.some((x) => x.id === i.matchId);
  const save = async () => {
    const keep = keepReview();
    const ready = items.filter((i) => i.name.trim());
    if (!ready.length) return go("add");
    const plain = ({ name, location, kind, level, count }) => ({ name, location, kind, level, count });
    const fresh = ready.filter((i) => !isSame(i)).map(plain);
    const updates = ready.filter(isSame).map((i) => ({ id: i.matchId, before: (({ kind, level, count }) => ({ kind, level, count }))(state.items.find((x) => x.id === i.matchId)), after: { kind: i.kind, level: i.level || "full", count: i.count } }));
    go("busy", { text: "Adding…" });
    try {
      const r = fresh.length ? await api("POST", "items", { items: fresh }) : { items: [] };
      for (const u of updates) await api("PATCH", `items/${u.id}`, u.after);
      await refresh();
      go("kitchen");
      const ids = r.items.map((x) => x.id);
      const said = [ids.length ? `Added ${ids.length} ${ids.length === 1 ? "thing" : "things"}` : "", updates.length ? `updated ${updates.length}` : ""].filter(Boolean).join(", ");
      toast(said.charAt(0).toUpperCase() + said.slice(1), () => Promise.all([...ids.map((id) => api("DELETE", `items/${id}`)), ...updates.map((u) => api("PATCH", `items/${u.id}`, u.before))]));
    } catch (e) {
      go("review", keep);
      toast(e.message);
    }
  };
  const n = items.length;
  const nSame = items.filter(isSame).length;
  return [
    back("add", "Cancel"),
    heading("Check these", view.mode === "receipt" ? "Same order as your receipt. Fix any names, and tap ✕ on anything that's wrong." : "Fix any names, and tap ✕ on anything that's wrong."),
    view.mode === "receipt" ? receiptCount(items, view.skipped || [], view.printedCount) : null,
    rows,
    h("h2", { class: "label" }, "Add more to this list"),
    h("div", { class: "add-more" },
      h("button", { class: "btn", onclick: () => go("typeIt", { say: true, keep: keepReview() }) }, h("span", { class: "ic" }, icon("mic")), "Say it"),
      h("button", { class: "btn", onclick: () => go("typeIt", { keep: keepReview() }) }, h("span", { class: "ic" }, icon("keyboard")), "Type it"),
      h("label", { class: "btn" }, h("span", { class: "ic" }, icon("camera")), "Photo of one thing", photoInput("item", keepReview())),
      view.mode === "shelf" ? h("label", { class: "btn" }, h("span", { class: "ic" }, icon("shelf")), "Another shelf", photoInput("shelf", keepReview())) : null),
    items.length && items.every((i) => i.location === "leftovers")
      ? h("button", { class: "btn center", onclick: () => { items.push({ name: "", location: "leftovers", kind: "level", count: 1 }); view.focus = true; render(); } }, "+ Another leftover")
      : null,
    h("button", { class: "btn primary center", onclick: save, disabled: n === 0 }, nSame ? (n === nSame ? `Update ${n === 1 ? "it" : `these ${n}`}` : `Add ${n - nSame}, update ${nSame}`) : n === 1 ? "Add it" : `Add these ${n}`),
  ];
}

/** How many things are being added, so it can be checked against the receipt. */
function receiptCount(items, skipped, printed) {
  const units = items.filter((i) => i.name.trim()).reduce((sum, i) => sum + (i.kind === "count" && i.location !== "leftovers" ? i.count : 1), 0);
  const total = units + skipped.length;
  let check = null;
  if (typeof printed === "number")
    check = total === printed
      ? h("div", { class: "count-ok" }, `✓ Matches the receipt: ${printed} items`)
      : h("div", { class: "count-off" }, `The receipt says ${printed} items. Check for anything missing.`);
  return h("div", { class: "card receipt-count" },
    h("div", { class: "big-n" }, units === 1 ? "Adding 1 item" : `Adding ${units} items`),
    skipped.length ? h("div", { class: "hint", style: "margin:0" }, `Left out (not food): ${skipped.join(", ")}`) : null,
    check);
}

// ----- one item -----

function item() {
  const i = state.items.find((x) => x.id === view.id);
  if (!i) return kitchen();
  const name = h("input", { class: "field", value: i.name, "aria-label": "Name" });
  name.addEventListener("change", () => { const v = name.value.trim(); if (v && v !== i.name) act(() => api("PATCH", `items/${i.id}`, { name: v })); });
  const patch = (p) => { Object.assign(i, p); render(); act(() => api("PATCH", `items/${i.id}`, p)); };
  return [
    back("kitchen", "Done"),
    heading(i.name),
    h("label", { class: "lbl" }, "Name"), name,
    h("div", { class: "lbl" }, "Where is it?"),
    h("div", { class: "choices" }, Object.entries(LOC).map(([v, l]) =>
      h("button", { "aria-pressed": i.location === v ? "true" : "false", onclick: () => patch({ location: v }) }, l))),
    i.location === "leftovers" ? null : [
      h("div", { class: "lbl" }, "How do you keep track?"),
      h("div", { class: "choices" },
        h("button", { "aria-pressed": i.kind === "level" ? "true" : "false", onclick: () => patch({ kind: "level" }) }, "Full / Half / Low"),
        h("button", { "aria-pressed": i.kind === "count" ? "true" : "false", onclick: () => patch({ kind: "count" }) }, "Count them")),
      h("div", { style: "margin-top:12px" }, i.kind === "count" ? counter(i) : levels(i)),
    ],
    h("button", { class: "btn danger", style: "margin-top:2rem", onclick: () => removeItem(i) }, "Delete"),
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
    heading("To buy", "Running low or out"),
    state.tobuy.length ? h("div", { class: "buy card" }, state.tobuy.map((t) => h("div", { class: "row" },
      h("button", { class: "check", onclick: () => gotIt(t) }, h("span", { class: "box", "aria-hidden": "true" }), h("span", {}, t.name, h("span", { class: "sr" }, ", tap when you have it"))),
      h("button", { class: "del", "aria-label": `Take ${t.name} off the list`, onclick: () => {
        act(() => api("DELETE", `tobuy/${t.id}`));
        toast(`${t.name} taken off`, () => api("POST", `tobuy/${t.id}/restore`));
      } }, "✕")))) : h("p", { class: "hint" }, "Nothing to buy. Things you mark Low or Gone show up here."),
    h("div", { class: "inline-add" }, input, h("button", { onclick: addTyped }, "Add")),
    h("h2", { class: "label" }, "Out of something you always have?"),
    offList.length ? h("div", { class: "chip-row" }, offList.map((s) => h("button", { class: "chip", onclick: () => act(() => api("POST", "tobuy", { name: s.name, staple_id: s.id })) }, `+ ${s.name}`))) :
      h("p", { class: "hint" }, state.staples.length ? "They're all on the list." : "Make a list of things you always keep around, like eggs and butter."),
    h("button", { class: "small-btn", style: "margin-top:12px", onclick: () => go("staples") }, "Edit always-have list"),
  ];
}

function gotIt(t) {
  state.tobuy = state.tobuy.filter((x) => x.id !== t.id);
  render();
  let result = null;
  act(async () => { result = await api("POST", `tobuy/${t.id}/bought`); });
  toast(`${t.name} crossed off`, () => api("POST", `tobuy/${t.id}/unbought`, { before: result && result.before }));
}

function staples() {
  const input = h("input", { class: "field", placeholder: "Like: eggs, butter, flour", "aria-label": "Add an always-have item", enterkeyhint: "done" });
  const addStaple = () => { const v = input.value.trim(); if (v) act(() => api("POST", "staples", { name: v })); };
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") addStaple(); });
  setTimeout(() => state.staples.length || input.focus(), 50);
  return [
    back("tobuy"),
    heading("Always have", "Things you keep around. Meal ideas count on these."),
    state.staples.length ? h("div", { class: "buy card list" }, state.staples.map((s) => h("div", { class: "row" },
      h("span", { class: "name" }, s.name),
      h("button", { class: "del", "aria-label": `Remove ${s.name}`, onclick: () => {
        act(() => api("DELETE", `staples/${s.id}`));
        toast(`${s.name} removed`, () => api("POST", `staples/${s.id}/restore`));
      } }, "✕")))) : null,
    h("div", { class: "inline-add" }, input, h("button", { onclick: addStaple }, "Add")),
  ];
}

// ----- meal ideas -----

function ideas() {
  if (!view.result && !view.loading && !view.error) loadIdeas();
  const outIds = new Set(state.tobuy.filter((t) => t.staple_id !== null).map((t) => t.staple_id));
  const r = view.result;
  let body;
  if (view.loading) body = h("div", { class: "busy" }, h("div", { class: "spinner" }), "Thinking about what you have…");
  else if (view.error) body = h("div", { class: "error" }, view.error);
  else if (r && r.empty) body = h("p", { class: "hint" }, "Add some food first, and CookBook will suggest meals.");
  else if (r) body = [
    r.ready.length ? r.ready.map((d) => h("div", { class: "idea card" }, h("b", {}, d.dish), h("div", { class: "chips" }, d.uses.map((u) => h("span", {}, u))))) :
      h("p", { class: "hint" }, "Nothing with everything on hand right now."),
    r.missingOne.length ? [
      h("h2", { class: "label" }, "Missing one thing"),
      r.missingOne.map((d) => h("div", { class: "idea card" },
        h("b", {}, d.dish),
        h("div", { class: "chips" }, d.uses.map((u) => h("span", {}, u)), h("span", { class: "miss" }, `Need ${d.missing.toLowerCase()}`)),
        state.tobuy.some((t) => t.name.toLowerCase() === d.missing.toLowerCase())
          ? h("span", { class: "hint", style: "margin:0" }, "On your To buy list")
          : h("button", { class: "small-btn", onclick: () => { act(() => api("POST", "tobuy", { name: d.missing })); toast(`${d.missing} added to To buy`); } }, "+ Add to To buy"))),
    ] : null,
  ];
  return [
    heading("What can I make?", "From what you have now"),
    h("button", { class: "btn", onclick: () => go("cookWith") },
      h("span", { class: "ic" }, icon("ideas")), h("span", {}, "Cook with these", h("small", {}, "Name some foods, get ideas"))),
    h("button", { class: "btn", onclick: () => go("recipe") },
      h("span", { class: "ic" }, icon("recipe")), h("span", {}, "Check a recipe", h("small", {}, "Do I have what it needs?"))),
    body,
    state.staples.length ? [
      h("h2", { class: "label" }, "Out of something?"),
      h("p", { class: "hint" }, "CookBook counts on these. Tap any you're out of, then Try again."),
      h("div", { class: "chip-row" }, state.staples.map((s) => {
        const out = outIds.has(s.id);
        return h("button", { class: "chip", "aria-pressed": out ? "true" : "false", onclick: () => toggleStaple(s, out) }, out ? `Out of ${s.name.toLowerCase()}` : s.name);
      })),
    ] : null,
    h("button", { class: "btn primary center", style: "margin-top:1.2rem", disabled: view.loading, onclick: () => { view = { name: "ideas" }; render(); } }, "Try again"),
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
  if (!out) toast(`${s.name} added to To buy`);
}

// ----- cook with these -----

function cookWith() {
  const box = h("textarea", { class: "field", placeholder: "Like: chicken, rice, broccoli", "aria-label": "Foods to cook with" }, view.text || "");
  if (!view.result && !view.loading && !view.text) setTimeout(() => box.focus(), 50);
  const r = view.result;
  return [
    back("ideas"),
    heading("Cook with these", "What do you want to use? Type it, or tap the 🎤 microphone on the keyboard and say it."),
    box,
    h("button", { class: "btn primary center", style: "margin-top:12px", disabled: view.loading, onclick: () => { const t = box.value.trim(); if (t) loadCookWith(t); } }, "Get ideas"),
    view.loading ? h("div", { class: "busy" }, h("div", { class: "spinner" }), "Thinking of dishes…") : null,
    view.error ? h("div", { class: "error" }, view.error) : null,
    r ? h("div", { class: "cook-results" }, r.dishes.map(cookDish)) : null,
  ];
}

async function loadCookWith(text) {
  view = { name: "cookWith", text, loading: true };
  render();
  try {
    const r = await api("POST", "cookwith", { text });
    if (view.name === "cookWith") { view = { name: "cookWith", text, result: r }; render(); document.querySelector(".cook-results")?.scrollIntoView({ behavior: "smooth" }); }
  } catch (e) {
    if (view.name === "cookWith") { view = { name: "cookWith", text, error: e.message }; render(); }
  }
}

function cookDish(d) {
  const onToBuy = (name) => state.tobuy.some((t) => t.name.toLowerCase() === name.toLowerCase());
  const missing = d.also.filter((a) => a.status === "missing");
  const toAdd = missing.filter((a) => !onToBuy(a.name));
  const addMissing = async () => {
    const added = [];
    try {
      for (const a of toAdd) added.push((await api("POST", "tobuy", { name: a.name })).entry.id);
      await refresh();
      toast(`Added ${added.length === 1 ? toAdd[0].name : `${added.length} things`} to To buy`, () => Promise.all(added.map((id) => api("DELETE", `tobuy/${id}`))));
    } catch (e) {
      toast(e.message);
    }
  };
  return h("div", { class: "idea card" },
    h("b", {}, d.dish),
    h("div", { class: "chips" },
      d.uses.map((u) => h("span", {}, u)),
      d.also.map((a) => h("span", { class: a.status === "missing" ? "miss" : a.status === "low" ? "low" : null }, a.status === "missing" ? `Need ${a.name.toLowerCase()}` : a.status === "low" ? `${a.name} (low)` : a.name))),
    missing.length && !toAdd.length ? h("span", { class: "hint", style: "margin:0" }, "On your To buy list") : null,
    toAdd.length ? h("button", { class: "small-btn", onclick: addMissing }, toAdd.length === 1 ? `+ Add ${toAdd[0].name.toLowerCase()} to To buy` : `+ Add these ${toAdd.length} to To buy`) : null);
}

// ----- check a recipe -----

function recipe() {
  const box = h("textarea", { class: "field", placeholder: "Like: 2 cups flour, 3 eggs, butter, brown sugar", "aria-label": "What the recipe needs" }, view.text || "");
  if (!view.result && !view.loading && !view.text) setTimeout(() => box.focus(), 50);
  const check = () => { const t = box.value.trim(); if (t) checkRecipe({ text: t }); };
  const r = view.result;
  const photo = h("label", { class: "btn" }, h("span", { class: "ic" }, icon("camera")),
    h("span", {}, "Photo of the recipe", h("small", {}, "A recipe card or a page")),
    h("input", { type: "file", accept: "image/*", class: "sr", onchange: async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try { checkRecipe({ image: await shrink(f, 2000) }, true); } catch (err) { toast(err.message); }
    } }));
  return [
    back("ideas"),
    heading("Check a recipe", "List what the recipe needs. Type it, or tap the 🎤 microphone on the keyboard and read it out."),
    box,
    h("button", { class: "btn primary center", style: "margin-top:12px", disabled: view.loading, onclick: check }, "Check my kitchen"),
    r || view.loading ? null : photo,
    view.loading ? h("div", { class: "busy" }, h("div", { class: "spinner" }), view.photo ? "Reading the recipe…" : "Checking your kitchen…") : null,
    view.error ? h("div", { class: "error" }, view.error) : null,
    r ? recipeResult(r.ingredients) : null,
  ];
}

async function checkRecipe(body, isPhoto) {
  const text = body.text || view.text || "";
  view = { name: "recipe", text, loading: true, photo: isPhoto };
  render();
  try {
    const r = await api("POST", "recipe", body);
    // A photo's ingredients go in the box, so she can see what was read and fix it.
    const shown = isPhoto ? r.ingredients.map((i) => i.name).join(", ") : text;
    if (view.name === "recipe") { view = { name: "recipe", text: shown, result: r }; render(); document.querySelector(".recipe-sum")?.scrollIntoView({ behavior: "smooth" }); }
  } catch (e) {
    if (view.name === "recipe") { view = { name: "recipe", text, error: e.message }; render(); }
  }
}

function recipeResult(list) {
  const missing = list.filter((i) => i.status === "missing");
  const low = list.filter((i) => i.status === "low");
  const have = list.filter((i) => i.status === "have");
  const onToBuy = (name) => state.tobuy.some((t) => t.name.toLowerCase() === name.toLowerCase());
  const toAdd = missing.filter((i) => !onToBuy(i.name));
  const where = (f) => [f.where, f.amount].filter(Boolean).join(", ");
  const row = (i) => {
    let sub;
    if (i.status === "missing") {
      sub = [i.ranOut ? "You ran out" : null, i.similar.length ? `You have ${i.similar.join(", ")}` : null, onToBuy(i.name) ? "On your To buy list" : null].filter(Boolean).join(". ");
    } else sub = i.found.map((f) => (f.name.toLowerCase() === i.name.toLowerCase() ? where(f) : `${f.name}: ${where(f)}`)).join(" · ");
    return h("div", { class: `ing ${i.status}` }, h("b", {}, i.name), sub ? h("small", {}, sub) : null);
  };
  const addMissing = async () => {
    const added = [];
    try {
      for (const i of toAdd) added.push((await api("POST", "tobuy", { name: i.name })).entry.id);
      await refresh();
      toast(`Added ${added.length === 1 ? toAdd[0].name : `${added.length} things`} to To buy`, () => Promise.all(added.map((id) => api("DELETE", `tobuy/${id}`))));
    } catch (e) {
      toast(e.message);
      refresh().catch(() => {});
    }
  };
  const nHave = have.length + low.length;
  return [
    h("div", { class: `card recipe-sum ${missing.length ? "" : "all"}` },
      missing.length ? `You have ${nHave} of ${list.length}. Missing ${missing.length}.` : `You have everything${low.length ? ", but some is low" : ""}.`),
    missing.length ? [
      h("h2", { class: "label" }, "You don't have"),
      h("div", { class: "card ings" }, missing.map(row)),
      toAdd.length ? h("button", { class: "btn primary center", onclick: addMissing },
        toAdd.length === 1 ? `Add ${toAdd[0].name.toLowerCase()} to To buy` : `Add these ${toAdd.length} to To buy`) : null,
    ] : null,
    low.length ? [
      h("h2", { class: "label" }, "Running low"),
      h("div", { class: "card ings" }, low.map(row)),
      h("p", { class: "hint" }, "Low things are already on your To buy list."),
    ] : null,
    have.length ? [h("h2", { class: "label" }, "You have"), h("div", { class: "card ings" }, have.map(row))] : null,
    h("button", { class: "btn center", style: "margin-top:1rem", onclick: () => go("recipe") }, "Check another recipe"),
  ];
}

// ---------- start ----------

function startScreen(...kids) {
  document.getElementById("app").replaceChildren(h("div", { class: "brand" }, wordmark(), h("p", { class: "tagline" }, "The Cook family's kitchen")), ...kids);
}

if (!key) {
  startScreen(h("p", {}, "Open CookBook from the link James sent you."));
} else {
  startScreen(h("div", { class: "busy" }, h("div", { class: "spinner" })));
  refresh().catch((e) => {
    startScreen(h("div", { class: "error" }, e.message), h("button", { class: "btn primary center", onclick: () => location.reload() }, "Try again"));
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && ["kitchen", "tobuy"].includes(view.name)) refresh().catch(() => {}); });
}
