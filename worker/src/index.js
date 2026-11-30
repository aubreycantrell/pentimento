// Pentimento Worker
// Same shape as the Collage Collaborator / Maquette Worker: one Cloudflare
// Worker, OpenAI calls server-side, R2 for per-session storage.
//
// Routes
//   GET    /health                 liveness (no auth)
//   GET    /check                  validates the access code
//   POST   /extract                multipart {image} -> {sessionId, items}
//   POST   /expand                 JSON -> {fragments}
//   POST   /thread                 JSON -> {threads}
//   POST   /weave                  JSON -> {threads}   (combine pinned fragments) [PILOT] P2
//   POST   /table/fill             JSON -> {cells}
//   GET    /session/:id            saved graph state
//   PUT    /session/:id            save graph state
//   GET    /session/:id/image      the uploaded image (private bucket)
//   DELETE /session/:id            delete everything for the session

import {
  LENSES,
  LENS_BY_ID,
  NARRATIVE_STANCE,
  EXTRACT_SYSTEM,
  EXTRACT_PROMPT,
  buildExpandPrompt,
  buildThreadPrompt,
  buildWeavePrompt,
  buildTablePrompt,
} from "./prompts.js";

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_STATE_BYTES = 1024 * 1024;
const SID_RE = /^[a-f0-9-]{36}$/;
const MAX_EXISTING = 24;

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request.headers.get("Origin") || "", env);
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });

    const url = new URL(request.url);
    const reply = (data, status = 200) => json(data, status, cors);
    const method = request.method;

    try {
      if (url.pathname === "/health") return reply({ ok: true });

      // Optional shared access code (closes the open-endpoint gap from
      // Collage Collaborator). Set with `wrangler secret put ACCESS_CODE`.
      if (env.ACCESS_CODE && request.headers.get("X-Access-Code") !== env.ACCESS_CODE) {
        return reply({ error: "Invalid access code" }, 401);
      }

      if (url.pathname === "/check") return reply({ ok: true });
      if (url.pathname === "/extract" && method === "POST") return reply(await handleExtract(request, env));
      if (url.pathname === "/expand" && method === "POST") return reply(await handleExpand(request, env));
      if (url.pathname === "/thread" && method === "POST") return reply(await handleThread(request, env));
      // [PILOT] P2
      if (url.pathname === "/weave" && method === "POST") return reply(await handleWeave(request, env));
      if (url.pathname === "/table/fill" && method === "POST") return reply(await handleTable(request, env));

      const m = url.pathname.match(/^\/session\/([a-f0-9-]{36})(\/image)?$/);
      if (m) {
        const sid = m[1];
        if (m[2]) {
          if (method !== "GET") return reply({ error: "Method not allowed" }, 405);
          const obj = await env.PENTIMENTO.get(`sessions/${sid}/image`);
          if (!obj) return reply({ error: "Not found" }, 404);
          return new Response(obj.body, {
            headers: {
              ...cors,
              "content-type": obj.httpMetadata?.contentType || "image/jpeg",
              "cache-control": "private, no-store",
            },
          });
        }
        if (method === "GET") {
          const obj = await env.PENTIMENTO.get(`sessions/${sid}/state.json`);
          if (!obj) return reply({ error: "Not found" }, 404);
          return reply({ state: JSON.parse(await obj.text()) });
        }
        if (method === "PUT") {
          const text = await request.text();
          if (text.length > MAX_STATE_BYTES) throw httpError(413, "State too large");
          JSON.parse(text); // validate
          const head = await env.PENTIMENTO.head(`sessions/${sid}/image`);
          if (!head) throw httpError(404, "Unknown session");
          await env.PENTIMENTO.put(`sessions/${sid}/state.json`, text, {
            httpMetadata: { contentType: "application/json" },
          });
          return reply({ ok: true, savedAt: Date.now() });
        }
        if (method === "DELETE") {
          await deletePrefix(env, `sessions/${sid}/`);
          return reply({ ok: true });
        }
        return reply({ error: "Method not allowed" }, 405);
      }

      return reply({ error: "Not found" }, 404);
    } catch (err) {
      console.error(err);
      return reply({ error: err.message || "Unexpected error" }, err.status || 500);
    }
  },
};

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

async function handleExtract(request, env) {
  const form = await request.formData();
  const image = form.get("image");
  if (!(image instanceof File)) throw httpError(400, "No image uploaded");
  if (image.size > MAX_IMAGE_BYTES) throw httpError(413, "Image too large (8 MB max)");

  const sessionId = crypto.randomUUID();
  const buf = await image.arrayBuffer();
  const type = image.type || "image/jpeg";

  await env.PENTIMENTO.put(`sessions/${sessionId}/image`, buf, {
    httpMetadata: { contentType: type },
    customMetadata: { createdAt: String(Date.now()) },
  });

  const out = await chatJSON(env, {
    model: env.VISION_MODEL || "gpt-4o",
    temperature: 0.3,
    maxTokens: 1800,
    messages: [
      { role: "system", content: EXTRACT_SYSTEM },
      {
        role: "user",
        content: [
          { type: "text", text: EXTRACT_PROMPT },
          { type: "image_url", image_url: { url: toDataUrl(buf, type), detail: "high" } },
        ],
      },
    ],
  });

  return { sessionId, items: normalizeItems(out.items) };
}

async function handleExpand(request, env) {
  const body = await readJson(request);
  const sid = requireSid(body.sessionId);
  const node = body.node || {};
  if (node.kind === "fragment" ? !clean(node.text) : !clean(node.label)) {
    throw httpError(400, "Node needs a label or text");
  }

  const lensIds = (Array.isArray(body.lenses) && body.lenses.length ? body.lenses : LENSES.map((l) => l.id))
    .filter((id) => LENS_BY_ID[id]);
  if (!lensIds.length) throw httpError(400, "No valid lenses");

  const perLens = clampInt(body.perLens, 1, 3, 1);
  // [PILOT] P1 saw siblings that "said the same thing in different words":
  // generate one more candidate per lens (4 instead of 3) for the filter.
  const candidatesPerLens = perLens + 3;
  const existing = cleanTexts(body.existing);
  const ancestors = cleanTexts(body.ancestors).slice(-6);

  const prompt = buildExpandPrompt({
    node: {
      kind: node.kind === "fragment" ? "fragment" : "item",
      label: clean(node.label),
      description: clean(node.description),
      alternates: cleanTexts(node.alternates).slice(0, 3),
      text: clean(node.text),
      sourceLabels: cleanTexts(node.sourceLabels).slice(0, 8),
    },
    ancestors,
    lensIds,
    existing,
    candidatesPerLens,
  });

  const out = await chatJSON(env, {
    model: env.TEXT_MODEL || "gpt-4o",
    temperature: 1.0,
    maxTokens: 1600,
    messages: [
      { role: "system", content: NARRATIVE_STANCE },
      { role: "user", content: await withImage(env, sid, prompt) },
    ],
  });

  const candidates = (Array.isArray(out.fragments) ? out.fragments : [])
    .map((f) => ({ group: clean(f?.lens), text: clean(f?.text) }))
    .filter((f) => f.text && LENS_BY_ID[f.group]);

  const chosen = await pickDiverse(env, candidates, existing, { groups: lensIds, perGroup: perLens });
  return { fragments: chosen.map((c) => ({ lens: c.group, text: c.text, novelty: c.novelty })) };
}

async function handleThread(request, env) {
  const body = await readJson(request);
  const sid = requireSid(body.sessionId);
  const nodes = (Array.isArray(body.nodes) ? body.nodes : [])
    .map((n) => ({ label: clean(n?.label), description: clean(n?.description) }))
    .filter((n) => n.label)
    .slice(0, 6);
  if (nodes.length < 2) throw httpError(400, "Select at least two items");

  const count = clampInt(body.count, 1, 4, 2);
  const existing = cleanTexts(body.existing);

  const out = await chatJSON(env, {
    model: env.TEXT_MODEL || "gpt-4o",
    temperature: 1.0,
    maxTokens: 1400,
    messages: [
      { role: "system", content: NARRATIVE_STANCE },
      {
        role: "user",
        content: await withImage(env, sid, buildThreadPrompt({ nodes, existing, candidates: count * 3 })),
      },
    ],
  });

  const candidates = (Array.isArray(out.threads) ? out.threads : [])
    .map((t) => ({ text: clean(t?.text), connection: clean(t?.connection) }))
    .filter((t) => t.text);

  const chosen = await pickDiverse(env, candidates, existing, { total: count });
  return { threads: chosen.map((c) => ({ text: c.text, connection: c.connection, novelty: c.novelty })) };
}

// [PILOT] P2: weave pinned fragments into one larger idea.
async function handleWeave(request, env) {
  const body = await readJson(request);
  const sid = requireSid(body.sessionId);
  const fragments = cleanTexts(body.fragments).slice(0, 6);
  if (fragments.length < 2) throw httpError(400, "Select at least two fragments");
  const count = clampInt(body.count, 1, 4, 2);
  const existing = cleanTexts(body.existing);

  const out = await chatJSON(env, {
    model: env.TEXT_MODEL || "gpt-4o",
    temperature: 1.0,
    maxTokens: 1400,
    messages: [
      { role: "system", content: NARRATIVE_STANCE },
      {
        role: "user",
        content: await withImage(env, sid, buildWeavePrompt({ fragments, existing, candidates: count * 3 })),
      },
    ],
  });

  const candidates = (Array.isArray(out.threads) ? out.threads : [])
    .map((t) => ({ text: clean(t?.text), connection: clean(t?.connection) }))
    .filter((t) => t.text);

  const chosen = await pickDiverse(env, candidates, existing, { total: count });
  return { threads: chosen.map((c) => ({ text: c.text, connection: c.connection, novelty: c.novelty })) };
}

async function handleTable(request, env) {
  const body = await readJson(request);
  const sid = requireSid(body.sessionId);
  const items = (Array.isArray(body.items) ? body.items : [])
    .map((it) => ({ id: clean(it?.id), label: clean(it?.label), description: clean(it?.description) }))
    .filter((it) => it.id && it.label)
    .slice(0, 30);
  const columns = cleanTexts(body.columns).slice(0, 12);
  if (!items.length || !columns.length) throw httpError(400, "Need items and columns");

  const out = await chatJSON(env, {
    model: env.TEXT_MODEL || "gpt-4o",
    temperature: 0.9,
    maxTokens: 2400,
    messages: [
      { role: "system", content: NARRATIVE_STANCE },
      {
        role: "user",
        content: await withImage(env, sid, buildTablePrompt({ items, columns, fixed: body.fixed || {} })),
      },
    ],
  });

  // Only return cells for known items/columns.
  const cells = {};
  const raw = out.cells && typeof out.cells === "object" ? out.cells : {};
  for (const it of items) {
    const row = raw[it.id];
    if (!row || typeof row !== "object") continue;
    for (const col of columns) {
      const v = clean(row[col]);
      if (v) (cells[it.id] ||= {})[col] = v;
    }
  }
  return { cells };
}

// ---------------------------------------------------------------------------
// Divergence control: generate extra candidates, embed them together with the
// fragments already in the tree, then greedily keep the candidates that are
// farthest (cosine distance) from everything already kept. Siblings end up
// meaningfully different instead of paraphrases.
// ---------------------------------------------------------------------------
async function pickDiverse(env, candidates, existingTexts, { groups, perGroup = 1, total = 1 }) {
  if (!candidates.length) return [];

  let vecs = null;
  try {
    vecs = await embed(env, [...candidates.map((c) => c.text), ...existingTexts]);
  } catch (e) {
    console.error("Embedding failed, falling back to first candidates:", e);
  }

  if (!vecs) {
    if (groups) {
      return groups.flatMap((g) =>
        candidates.filter((c) => c.group === g).slice(0, perGroup).map((c) => ({ ...c, novelty: null }))
      );
    }
    return candidates.slice(0, total).map((c) => ({ ...c, novelty: null }));
  }

  const candVecs = vecs.slice(0, candidates.length);
  const kept = vecs.slice(candidates.length); // existing fragments count as "already kept"
  const chosen = [];

  const minDist = (v) => (kept.length ? Math.min(...kept.map((u) => 1 - cosine(u, v))) : 1);

  const pickFrom = (indices, k) => {
    const pool = [...indices];
    for (let r = 0; r < k && pool.length; r++) {
      let best = pool[0];
      let bestScore = -Infinity;
      for (const i of pool) {
        const s = minDist(candVecs[i]);
        if (s > bestScore) {
          bestScore = s;
          best = i;
        }
      }
      pool.splice(pool.indexOf(best), 1);
      chosen.push({ ...candidates[best], novelty: Math.round(bestScore * 1000) / 1000 });
      kept.push(candVecs[best]);
    }
  };

  if (groups) {
    for (const g of groups) {
      pickFrom(candidates.map((c, i) => (c.group === g ? i : -1)).filter((i) => i >= 0), perGroup);
    }
  } else {
    pickFrom(candidates.map((_, i) => i), total);
  }
  return chosen;
}

function cosine(a, b) {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

// ---------------------------------------------------------------------------
// OpenAI helpers
// ---------------------------------------------------------------------------
async function chatJSON(env, { model, messages, temperature, maxTokens }) {
  if (!env.OPENAI_API_KEY) throw httpError(500, "OPENAI_API_KEY is not set");
  const body = {
    model,
    messages,
    response_format: { type: "json_object" },
    max_completion_tokens: maxTokens,
  };
  if (temperature !== undefined && env.SEND_TEMPERATURE !== "false") body.temperature = temperature;

  const r = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw httpError(502, `OpenAI error ${r.status}: ${await r.text()}`);
  const data = await r.json();
  const content = data?.choices?.[0]?.message?.content || "{}";
  try {
    return JSON.parse(content);
  } catch {
    throw httpError(502, "Model returned invalid JSON");
  }
}

async function embed(env, texts) {
  const r = await fetch("https://api.openai.com/v1/embeddings", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: env.EMBED_MODEL || "text-embedding-3-small", input: texts }),
  });
  if (!r.ok) throw new Error(`Embedding error ${r.status}: ${await r.text()}`);
  const data = await r.json();
  return data.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
}

// Every narrative call sees the image (low detail keeps it cheap) so seeds
// stay grounded in what is actually there.
async function withImage(env, sid, text) {
  const obj = await env.PENTIMENTO.get(`sessions/${sid}/image`);
  if (!obj) throw httpError(404, "Session image not found (it may have been deleted)");
  const buf = await obj.arrayBuffer();
  const type = obj.httpMetadata?.contentType || "image/jpeg";
  return [
    { type: "text", text },
    { type: "image_url", image_url: { url: toDataUrl(buf, type), detail: "low" } },
  ];
}

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------
function normalizeItems(raw) {
  const list = Array.isArray(raw) ? raw : [];
  return list
    .map((it, i) => {
      const label = clean(it?.label).slice(0, 60);
      if (!label) return null;
      let bbox = Array.isArray(it?.bbox) && it.bbox.length === 4 ? it.bbox.map(Number) : null;
      if (bbox && bbox.some((n) => !Number.isFinite(n))) bbox = null;
      if (bbox) {
        // Some models return pixel or percent values; rescale if needed.
        const max = Math.max(...bbox);
        if (max > 1.5) bbox = bbox.map((n) => n / (max > 100 ? 1000 : 100));
        let [x, y, w, h] = bbox.map((n) => Math.min(1, Math.max(0, n)));
        w = Math.min(w, 1 - x);
        h = Math.min(h, 1 - y);
        bbox = [x, y, w, h];
      }
      return {
        id: `i${i + 1}`,
        label,
        description: clean(it?.description).slice(0, 240),
        alternates: cleanTexts(it?.alternate_readings).slice(0, 2),
        bbox,
      };
    })
    .filter(Boolean)
    .slice(0, 16);
}

async function deletePrefix(env, prefix) {
  let cursor;
  do {
    const listed = await env.PENTIMENTO.list({ prefix, cursor });
    const keys = listed.objects.map((o) => o.key);
    if (keys.length) await env.PENTIMENTO.delete(keys);
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);
}

function toDataUrl(buf, type) {
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return `data:${type};base64,${btoa(binary)}`;
}

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    throw httpError(400, "Invalid JSON body");
  }
}

function requireSid(sid) {
  if (typeof sid !== "string" || !SID_RE.test(sid)) throw httpError(400, "Invalid sessionId");
  return sid;
}

function clean(v) {
  return typeof v === "string" ? v.trim() : "";
}

function cleanTexts(v) {
  return (Array.isArray(v) ? v : [])
    .map((t) => clean(t).slice(0, 400))
    .filter(Boolean)
    .slice(-MAX_EXISTING);
}

function clampInt(v, min, max, dflt) {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
}

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

function corsHeaders(origin, env) {
  const allowed = (env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  let isLocal = false;
  try {
    const h = new URL(origin).hostname;
    isLocal = h === "localhost" || h === "127.0.0.1";
  } catch {}
  const allow = isLocal || allowed.includes(origin) ? origin : allowed[0] || "*";
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,X-Access-Code",
    Vary: "Origin",
  };
}

function json(data, status, cors) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", ...cors },
  });
}