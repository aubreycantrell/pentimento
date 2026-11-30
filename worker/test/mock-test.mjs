// Runs the Worker in Node against a fake R2 bucket and a mocked OpenAI API.
// No network calls, no credits spent.  `node test/mock-test.mjs`
import assert from "node:assert/strict";
import worker from "../src/index.js";

// ---- fake R2 ----
class FakeR2 {
  constructor() { this.store = new Map(); }
  async put(key, value, opts = {}) {
    const buf = typeof value === "string" ? new TextEncoder().encode(value) : new Uint8Array(value);
    this.store.set(key, { buf, httpMetadata: opts.httpMetadata || {} });
  }
  async get(key) {
    const o = this.store.get(key);
    if (!o) return null;
    return {
      httpMetadata: o.httpMetadata,
      body: o.buf,
      arrayBuffer: async () => o.buf.buffer.slice(o.buf.byteOffset, o.buf.byteOffset + o.buf.byteLength),
      text: async () => new TextDecoder().decode(o.buf),
    };
  }
  async head(key) { return this.store.has(key) ? {} : null; }
  async list({ prefix }) {
    return { objects: [...this.store.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false };
  }
  async delete(keys) { for (const k of [].concat(keys)) this.store.delete(k); }
}

// ---- mocked OpenAI ----
const calls = [];
globalThis.fetch = async (url, init) => {
  const body = JSON.parse(init.body);
  calls.push({ url, body });
  if (url.endsWith("/embeddings")) {
    // Deterministic pseudo-embeddings: texts containing "teacup" cluster together.
    const data = body.input.map((t, index) => ({
      index,
      embedding: t.includes("teacup") ? [1, 0, (t.length % 5) / 50] : [0, 1, (t.length % 5) / 50],
    }));
    return new Response(JSON.stringify({ data }));
  }
  const userText = JSON.stringify(body.messages[1].content);
  let content;
  if (userText.includes("List the distinct items")) {
    content = { items: [
      { label: "chipped blue teacup", description: "A teacup on a sill.", alternate_readings: ["sugar bowl"], bbox: [0.1, 0.5, 0.2, 0.2] },
      { label: "cracked window", description: "Glass with a crack.", alternate_readings: [], bbox: [400, 100, 300, 300] },
    ] };
  } else if (userText.includes("pinned these fragments")) {
    content = { threads: [
      { connection: "same afternoon", text: "She kept the ticket in the cup until the window rattled." },
      { connection: "a habit", text: "Every Sunday the window was opened and the cup refilled." },
    ] };
  } else if (userText.includes("thread fragments")) {
    content = { threads: [
      { connection: "shared secret", text: "The teacup caught the glass when the window broke." },
      { connection: "coincidence", text: "Both arrived on the same train in 1962." },
      { connection: "ownership", text: "teacup and window both belong to the night porter." },
    ] };
  } else if (userText.includes("Fill in a table")) {
    content = { cells: { i1: { mood: "restless" }, i2: { mood: "patient", bogus: "x" }, i99: { mood: "nope" } } };
  } else {
    content = { fragments: [
      { lens: "before", text: "teacup was a wedding gift." },
      { lens: "before", text: "Someone carried it across a border in a sock." },
      { lens: "before", text: "teacup won at a fair." },
      { lens: "hidden", text: "A folded receipt under the saucer." },
      { lens: "bogus", text: "should be dropped" },
    ] };
  }
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }));
};

const env = { PENTIMENTO: new FakeR2(), OPENAI_API_KEY: "test", ACCESS_CODE: "abc", ALLOWED_ORIGINS: "https://aubreycantrell.github.io" };
const call = (path, init = {}) =>
  worker.fetch(new Request("https://w.test" + path, {
    ...init,
    headers: { "X-Access-Code": "abc", Origin: "https://aubreycantrell.github.io", ...(init.headers || {}) },
  }), env);
const jsonCall = (path, payload, method = "POST") =>
  call(path, { method, body: JSON.stringify(payload), headers: { "Content-Type": "application/json" } });

// auth
assert.equal((await worker.fetch(new Request("https://w.test/check"), env)).status, 401);
assert.equal((await call("/check")).status, 200);

// extract
const fd = new FormData();
fd.append("image", new File([new Uint8Array([255, 216, 255, 1, 2, 3])], "x.jpg", { type: "image/jpeg" }));
let r = await call("/extract", { method: "POST", body: fd });
assert.equal(r.status, 200);
assert.equal(r.headers.get("Access-Control-Allow-Origin"), "https://aubreycantrell.github.io");
const { sessionId, items } = await r.json();
assert.equal(items.length, 2);
assert.deepEqual(items[1].bbox, [0.4, 0.1, 0.3, 0.3]); // pixel coords rescaled
assert.deepEqual(items[0].alternates, ["sugar bowl"]);

// expand (two lenses, one per lens, diversity against existing teacup fragment)
r = await jsonCall("/expand", { sessionId, node: { kind: "item", label: "chipped blue teacup" }, lenses: ["before", "hidden"], existing: ["teacup on a sill"] });
let out = await r.json();
assert.equal(r.status, 200, JSON.stringify(out));
assert.equal(out.fragments.length, 2);
assert.equal(out.fragments[0].lens, "before");
assert.ok(!out.fragments[0].text.includes("teacup"), "diversity filter should avoid the teacup cluster");
assert.ok(typeof out.fragments[0].novelty === "number");
const expandReq = calls.find((c) => c.url.includes("chat") && JSON.stringify(c.body).includes("For each lens"));
assert.ok(JSON.stringify(expandReq.body).includes("data:image/jpeg;base64"), "image attached to narrative call");

// expand from a fragment (re-root)
r = await jsonCall("/expand", { sessionId, node: { kind: "fragment", text: "A folded receipt under the saucer.", sourceLabels: ["teacup"] } });
assert.equal(r.status, 200);

// thread
r = await jsonCall("/thread", { sessionId, nodes: [{ label: "teacup" }, { label: "window" }], count: 2, existing: ["teacup story"] });
out = await r.json();
assert.equal(out.threads.length, 2);
assert.ok(out.threads.every((t) => t.connection));

r = await jsonCall("/thread", { sessionId, nodes: [{ label: "teacup" }] });
assert.equal(r.status, 400);

// weave
r = await jsonCall("/weave", { sessionId, fragments: ["A ticket in the cup.", "The window rattles."], count: 1 });
out = await r.json();
assert.equal(r.status, 200, JSON.stringify(out));
assert.equal(out.threads.length, 1);
assert.ok(JSON.stringify(calls.at(-2).body).includes("pinned these fragments") || JSON.stringify(calls.at(-1).body).includes("pinned these fragments"));
r = await jsonCall("/weave", { sessionId, fragments: ["only one"] });
assert.equal(r.status, 400);

// table
r = await jsonCall("/table/fill", { sessionId, items: [{ id: "i1", label: "teacup" }, { id: "i2", label: "window" }], columns: ["mood"], fixed: { i1: { secret: "it was stolen" } } });
out = await r.json();
assert.deepEqual(out.cells, { i1: { mood: "restless" }, i2: { mood: "patient" } });
assert.ok(JSON.stringify(calls.at(-1).body).includes("it was stolen"));

// session save / load / image / delete
r = await jsonCall(`/session/${sessionId}`, { items: { a: 1 } }, "PUT");
assert.equal(r.status, 200);
r = await call(`/session/${sessionId}`);
assert.deepEqual((await r.json()).state, { items: { a: 1 } });
r = await call(`/session/${sessionId}/image`);
assert.equal(r.status, 200);
assert.equal(r.headers.get("content-type"), "image/jpeg");
r = await call(`/session/${sessionId}`, { method: "DELETE" });
assert.equal(r.status, 200);
assert.equal(env.PENTIMENTO.store.size, 0);
r = await jsonCall("/expand", { sessionId, node: { kind: "item", label: "x" } });
assert.equal(r.status, 404);

console.log("All worker tests passed.");
