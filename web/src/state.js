// Single source of truth for the graph, the table, and the scratchpad.
// Graph and table both read from `items`, so editing a label in either view
// updates the other.

export const LENSES = ["before", "after", "hidden", "whose"];

// [PILOT] P3 asked what "hidden" and "whose" meant. Shown as tooltips on the
// lens buttons and in the first-run guide.
export const LENS_HELP = {
  before: "What happened just before — how it got here",
  after: "What happens to it next",
  hidden: "What the image can't show — inside, behind, or a secret",
  whose: "Whose point of view it matters to",
};

export const DEFAULT_COLUMNS = ["mood", "secret", "time period", "who touched it last"];

// [PILOT] P3 didn't know what the table columns meant.
export const COLUMN_HELP = {
  mood: "The feeling around this item",
  secret: "Something it hides, or something hidden about it",
  "time period": "When this might be",
  "who touched it last": "A person or presence connected to it",
};

// [PILOT] Each item gets a colour so fragments, table rows and image boxes
// can be traced back to it (P1 "wasn't sure which object a fragment was
// referring to"; P3 "nodes were hard to distinguish").
export const ITEM_COLORS = 8;

export const initialState = {
  sessionId: null,
  imageUrl: null,
  imageSize: null,
  items: {},        // id -> {id, label, description, alternates, bbox, manual, color}
  fragments: {},    // id -> {id, kind:'lens'|'thread'|'weave'|'cell', lens, connection, text, parentId, sources, pinned, edited, novelty}
  columns: DEFAULT_COLUMNS,
  cells: {},        // itemId -> col -> {value, byUser}
  positions: {},    // nodeId -> {x, y}
  pins: [],         // fragment ids, in pin order
  draft: "",
  trash: [],        // [PILOT] pruned branches, newest last, for undo (P1, P2)
  connectSel: [],   // [PILOT] item ids chosen with the "connect" toggle (P1, P2, P3)
  hover: null,      // item ids to highlight on the image
};

export function uid(prefix) {
  return prefix + Math.random().toString(36).slice(2, 9);
}

export const itemNodeId = (id) => `item:${id}`;
export const fragNodeId = (id) => `frag:${id}`;

// Persisted subset (the image itself lives in R2).
export function persistable(s) {
  const { items, fragments, columns, cells, positions, pins, draft, imageSize, trash } = s;
  return { items, fragments, columns, cells, positions, pins, draft, imageSize, trash };
}

function nextColor(items) {
  return Object.keys(items).length % ITEM_COLORS;
}

// All fragment ids that descend from a node id (item:... or frag:...).
function descendants(fragments, nodeId) {
  const out = new Set();
  const stack = [nodeId];
  while (stack.length) {
    const cur = stack.pop();
    for (const f of Object.values(fragments)) {
      if (f.parentId === cur && !out.has(f.id)) {
        out.add(f.id);
        stack.push(fragNodeId(f.id));
      }
    }
  }
  return out;
}

function removeFragments(state, ids) {
  if (!ids.size) return state;
  const fragments = { ...state.fragments };
  const positions = { ...state.positions };
  for (const id of ids) {
    delete fragments[id];
    delete positions[fragNodeId(id)];
  }
  return { ...state, fragments, positions, pins: state.pins.filter((p) => !ids.has(p)) };
}

export function reducer(state, a) {
  switch (a.type) {
    case "LOAD_SESSION": {
      const items = {};
      a.items.forEach((it, i) => (items[it.id] = { ...it, color: i % ITEM_COLORS }));
      return { ...initialState, sessionId: a.sessionId, imageUrl: a.imageUrl, imageSize: a.imageSize, items };
    }
    case "RESTORE": {
      const saved = { ...a.saved };
      // Sessions saved before colours existed get them now.
      const items = {};
      Object.values(saved.items || {}).forEach((it, i) => (items[it.id] = { color: i % ITEM_COLORS, ...it }));
      return { ...initialState, ...saved, items, trash: saved.trash || [], sessionId: a.sessionId, imageUrl: a.imageUrl };
    }
    case "RESET":
      return initialState;

    case "ADD_ITEM":
      return { ...state, items: { ...state.items, [a.item.id]: { color: nextColor(state.items), ...a.item } } };
    case "UPDATE_ITEM":
      return { ...state, items: { ...state.items, [a.id]: { ...state.items[a.id], ...a.patch } } };
    case "REMOVE_ITEM": {
      const toRemove = descendants(state.fragments, itemNodeId(a.id));
      for (const f of Object.values(state.fragments)) {
        if ((f.kind === "thread" || f.kind === "weave") && f.sources.includes(a.id)) {
          toRemove.add(f.id);
          for (const d of descendants(state.fragments, fragNodeId(f.id))) toRemove.add(d);
        }
      }
      const next = removeFragments(state, toRemove);
      const items = { ...next.items };
      delete items[a.id];
      const cells = { ...next.cells };
      delete cells[a.id];
      const positions = { ...next.positions };
      delete positions[itemNodeId(a.id)];
      return { ...next, items, cells, positions, connectSel: next.connectSel.filter((x) => x !== a.id) };
    }

    case "TOGGLE_CONNECT": {
      const on = state.connectSel.includes(a.id);
      return { ...state, connectSel: on ? state.connectSel.filter((x) => x !== a.id) : [...state.connectSel, a.id] };
    }
    case "CLEAR_CONNECT":
      return { ...state, connectSel: [] };

    case "ADD_FRAGMENTS": {
      const fragments = { ...state.fragments };
      for (const f of a.fragments) fragments[f.id] = f;
      return { ...state, fragments };
    }
    case "UPDATE_FRAGMENT":
      return { ...state, fragments: { ...state.fragments, [a.id]: { ...state.fragments[a.id], ...a.patch } } };
    case "PRUNE": {
      // [PILOT] Pruning used to delete permanently. It now moves the branch
      // to `trash` so it can be restored (P1, P2 weren't sure it was permanent).
      const ids = descendants(state.fragments, fragNodeId(a.id));
      ids.add(a.id);
      const entry = {
        at: Date.now(),
        fragments: [...ids].map((id) => state.fragments[id]).filter(Boolean),
        positions: Object.fromEntries([...ids].filter((id) => state.positions[fragNodeId(id)]).map((id) => [fragNodeId(id), state.positions[fragNodeId(id)]])),
        pins: state.pins.filter((p) => ids.has(p)),
      };
      const next = removeFragments(state, ids);
      return { ...next, trash: [...state.trash, entry].slice(-20) };
    }
    case "UNDO_PRUNE": {
      const entry = state.trash.at(-1);
      if (!entry) return state;
      const fragments = { ...state.fragments };
      // A branch whose parent is gone (e.g. its item was removed) re-attaches nowhere; skip it.
      for (const f of entry.fragments) {
        const parentOk = !f.parentId || f.parentId.startsWith("frag:") || state.items[f.parentId.slice(5)];
        if (parentOk) fragments[f.id] = f;
      }
      return {
        ...state,
        fragments,
        positions: { ...state.positions, ...entry.positions },
        pins: [...state.pins, ...entry.pins.filter((p) => fragments[p] && !state.pins.includes(p))],
        trash: state.trash.slice(0, -1),
      };
    }
    case "TOGGLE_PIN": {
      const f = state.fragments[a.id];
      if (!f) return state;
      const pinned = !f.pinned;
      return {
        ...state,
        fragments: { ...state.fragments, [a.id]: { ...f, pinned } },
        pins: pinned ? [...state.pins, a.id] : state.pins.filter((p) => p !== a.id),
      };
    }

    case "ADD_COLUMN":
      if (!a.name || state.columns.includes(a.name)) return state;
      return { ...state, columns: [...state.columns, a.name] };
    case "REMOVE_COLUMN": {
      const cells = {};
      for (const [itemId, row] of Object.entries(state.cells)) {
        const { [a.name]: _, ...rest } = row;
        cells[itemId] = rest;
      }
      return { ...state, columns: state.columns.filter((c) => c !== a.name), cells };
    }
    case "SET_CELL":
      return {
        ...state,
        cells: {
          ...state.cells,
          [a.itemId]: { ...state.cells[a.itemId], [a.col]: { value: a.value, byUser: !!a.byUser } },
        },
      };
    case "MERGE_CELLS": {
      const cells = { ...state.cells };
      for (const [itemId, row] of Object.entries(a.cells)) {
        const cur = { ...cells[itemId] };
        for (const [col, value] of Object.entries(row)) {
          const existing = cur[col];
          if (existing?.byUser) continue;
          if (a.onlyEmpty && existing?.value) continue;
          cur[col] = { value, byUser: false };
        }
        cells[itemId] = cur;
      }
      return { ...state, cells };
    }

    case "SET_POSITIONS":
      return { ...state, positions: { ...state.positions, ...a.positions } };
    case "SET_DRAFT":
      return { ...state, draft: a.draft };
    case "SET_HOVER":
      return { ...state, hover: a.ids };
    default:
      return state;
  }
}

// ---- helpers used when building requests ----

export function fragmentTag(f) {
  if (f.kind === "lens") return f.lens;
  if (f.kind === "cell") return f.connection || "from the table";
  return f.connection || (f.kind === "weave" ? "woven" : "thread");
}

export function ancestorTexts(state, nodeId) {
  const out = [];
  let cur = nodeId;
  while (cur?.startsWith("frag:")) {
    const f = state.fragments[cur.slice(5)];
    if (!f) break;
    out.unshift(`${fragmentTag(f)}: ${f.text}`);
    cur = f.parentId;
  }
  if (cur?.startsWith("item:")) {
    const it = state.items[cur.slice(5)];
    if (it) out.unshift(`item: ${it.label}`);
  }
  return out;
}

export function existingTexts(state, parentId, limit = 24) {
  const all = Object.values(state.fragments);
  const siblings = all.filter((f) => f.parentId === parentId).map((f) => f.text);
  const rest = all.filter((f) => f.parentId !== parentId).map((f) => f.text);
  return [...siblings, ...rest.slice(-Math.max(0, limit - siblings.length))].slice(0, limit);
}