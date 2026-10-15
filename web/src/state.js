// Single source of truth for the graph, the table, and the scratchpad.
// Graph and table both read from `items`, so editing a label in either view
// updates the other.

export const LENSES = ["before", "after", "hidden", "whose"];
export const DEFAULT_COLUMNS = ["mood", "secret", "time period", "who touched it last"];

export const initialState = {
  sessionId: null,
  imageUrl: null,
  imageSize: null,
  items: {},        // id -> {id, label, description, alternates, bbox, manual}
  fragments: {},    // id -> {id, kind:'lens'|'thread', lens, connection, text, parentId, sources, pinned, edited, novelty}
  columns: DEFAULT_COLUMNS,
  cells: {},        // itemId -> col -> {value, byUser}
  positions: {},    // nodeId -> {x, y}
  pins: [],         // fragment ids, in pin order
  draft: "",
  hover: null,      // item ids to highlight on the image
};

export function uid(prefix) {
  return prefix + Math.random().toString(36).slice(2, 9);
}

export const itemNodeId = (id) => `item:${id}`;
export const fragNodeId = (id) => `frag:${id}`;

// Persisted subset (the image itself lives in R2).
export function persistable(s) {
  const { items, fragments, columns, cells, positions, pins, draft, imageSize } = s;
  return { items, fragments, columns, cells, positions, pins, draft, imageSize };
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
      for (const it of a.items) items[it.id] = it;
      return { ...initialState, sessionId: a.sessionId, imageUrl: a.imageUrl, imageSize: a.imageSize, items };
    }
    case "RESTORE":
      return { ...initialState, ...a.saved, sessionId: a.sessionId, imageUrl: a.imageUrl };
    case "RESET":
      return initialState;

    case "ADD_ITEM":
      return { ...state, items: { ...state.items, [a.item.id]: a.item } };
    case "UPDATE_ITEM":
      return { ...state, items: { ...state.items, [a.id]: { ...state.items[a.id], ...a.patch } } };
    case "REMOVE_ITEM": {
      const toRemove = descendants(state.fragments, itemNodeId(a.id));
      // Threads that used this item go too (with their branches).
      for (const f of Object.values(state.fragments)) {
        if (f.kind === "thread" && f.sources.includes(a.id)) {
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
      return { ...next, items, cells, positions };
    }

    case "ADD_FRAGMENTS": {
      const fragments = { ...state.fragments };
      for (const f of a.fragments) fragments[f.id] = f;
      return { ...state, fragments };
    }
    case "UPDATE_FRAGMENT":
      return { ...state, fragments: { ...state.fragments, [a.id]: { ...state.fragments[a.id], ...a.patch } } };
    case "PRUNE": {
      const ids = descendants(state.fragments, fragNodeId(a.id));
      ids.add(a.id);
      return removeFragments(state, ids);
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
      // AI fills: never overwrite the maker's own cells; optionally keep existing AI cells.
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

// Labels of the path from an item/thread down to this node, for context.
export function ancestorTexts(state, nodeId) {
  const out = [];
  let cur = nodeId;
  while (cur?.startsWith("frag:")) {
    const f = state.fragments[cur.slice(5)];
    if (!f) break;
    out.unshift(f.kind === "thread" ? `thread: ${f.text}` : `${f.lens}: ${f.text}`);
    cur = f.parentId;
  }
  if (cur?.startsWith("item:")) {
    const it = state.items[cur.slice(5)];
    if (it) out.unshift(`item: ${it.label}`);
  }
  return out;
}

// Fragments the model should steer away from: this node's children first,
// then the most recent fragments elsewhere in the tree.
export function existingTexts(state, parentId, limit = 24) {
  const all = Object.values(state.fragments);
  const siblings = all.filter((f) => f.parentId === parentId).map((f) => f.text);
  const rest = all.filter((f) => f.parentId !== parentId).map((f) => f.text);
  return [...siblings, ...rest.slice(-Math.max(0, limit - siblings.length))].slice(0, limit);
}
