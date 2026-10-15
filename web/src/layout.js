import { itemNodeId, fragNodeId } from "./state.js";

const ITEM_W = 190;
const FRAG_W = 250;
const ROOT_W = 180;

// Radial default layout: image at the center, items on a ring, each branch
// growing outward from its parent. Positions the maker drags are kept.
export function buildNodes(state, prevNodes, busy) {
  const prevById = new Map(prevNodes.map((n) => [n.id, n]));
  const centers = new Map(); // nodeId -> center point, for children to grow from
  const nodes = [];

  const place = (id, defaultCenter, width) => {
    const stored = state.positions[id];
    const prev = prevById.get(id);
    const pos = stored || prev?.position || { x: defaultCenter.x - width / 2, y: defaultCenter.y - 40 };
    centers.set(id, { x: pos.x + width / 2, y: pos.y + 40 });
    return pos;
  };

  const keep = (id) => {
    const prev = prevById.get(id);
    return prev ? { selected: prev.selected, measured: prev.measured } : {};
  };

  // Root
  nodes.push({
    id: "root",
    type: "root",
    position: place("root", { x: 0, y: 0 }, ROOT_W),
    data: { imageUrl: state.imageUrl },
    ...keep("root"),
    selectable: false,
  });

  // Items on a ring
  const items = Object.values(state.items);
  const R = Math.max(430, items.length * 62);
  items.forEach((it, i) => {
    const angle = (i / Math.max(1, items.length)) * Math.PI * 2 - Math.PI / 2;
    const id = itemNodeId(it.id);
    nodes.push({
      id,
      type: "item",
      position: place(id, { x: Math.cos(angle) * R, y: Math.sin(angle) * R }, ITEM_W),
      data: { item: it, busy: !!busy[id] },
      ...keep(id),
    });
  });

  // Fragments in creation order (parents always exist before children).
  // Siblings sit in a row perpendicular to the direction they grow in, so
  // they never stack on each other.
  const groupKey = (f) =>
    f.parentId || `thread:${[...f.sources].sort().join(",")}`;
  const childIndex = new Map();
  const childCount = new Map();
  for (const f of Object.values(state.fragments)) {
    const key = groupKey(f);
    childCount.set(key, (childCount.get(key) || 0) + 1);
  }

  const rowOf = (origin, angle, dist, k, m) => {
    const dir = { x: Math.cos(angle), y: Math.sin(angle) };
    const perp = { x: -dir.y, y: dir.x };
    // spacing depends on whether the row runs horizontally or vertically
    const step = Math.abs(perp.x) * (FRAG_W + 24) + Math.abs(perp.y) * 170;
    const off = (k - (m - 1) / 2) * step;
    return { x: origin.x + dir.x * dist + perp.x * off, y: origin.y + dir.y * dist + perp.y * off };
  };

  for (const f of Object.values(state.fragments)) {
    const id = fragNodeId(f.id);
    const key = groupKey(f);
    const k = childIndex.get(key) || 0;
    childIndex.set(key, k + 1);
    const m = childCount.get(key);

    let center;
    if (f.kind === "thread" && !f.parentId) {
      // Outside the ring, in the gap between the items it ties together.
      const pts = f.sources.map((s) => centers.get(itemNodeId(s))).filter(Boolean);
      const c = pts.length
        ? { x: pts.reduce((a, p) => a + p.x, 0) / pts.length, y: pts.reduce((a, p) => a + p.y, 0) / pts.length }
        : { x: 0, y: 0 };
      // Items on opposite sides average to ~the center; pick a side instead.
      const ang = Math.hypot(c.x, c.y) > 60 ? Math.atan2(c.y, c.x) : Math.atan2(pts[0]?.y || 0, pts[0]?.x || 1) + Math.PI / 2;
      center = rowOf({ x: 0, y: 0 }, ang, R * 1.5, k, m);
    } else {
      const p = centers.get(f.parentId) || { x: 0, y: 0 };
      const ang = Math.hypot(p.x, p.y) > 1 ? Math.atan2(p.y, p.x) : -Math.PI / 2;
      center = rowOf(p, ang, 300, k, m);
    }

    nodes.push({
      id,
      type: "fragment",
      position: place(id, center, FRAG_W),
      data: { fragment: f, busy: !!busy[id], sourceLabels: f.sources.map((s) => state.items[s]?.label).filter(Boolean) },
      ...keep(id),
    });
  }

  return nodes;
}

export function buildEdges(state) {
  const edges = [];
  for (const it of Object.values(state.items)) {
    edges.push({ id: `e-root-${it.id}`, source: "root", target: itemNodeId(it.id), type: "straight", className: "edge-item" });
  }
  for (const f of Object.values(state.fragments)) {
    const target = fragNodeId(f.id);
    if (f.kind === "thread" && !f.parentId) {
      for (const s of f.sources) {
        edges.push({ id: `e-${s}-${f.id}`, source: itemNodeId(s), target, type: "straight", className: "edge-thread" });
      }
    } else if (f.parentId) {
      edges.push({ id: `e-${f.parentId}-${f.id}`, source: f.parentId, target, type: "straight", className: "edge-frag" });
    }
  }
  return edges;
}
