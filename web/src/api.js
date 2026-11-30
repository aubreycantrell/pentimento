const API_BASE = (import.meta.env.VITE_API_BASE || "http://localhost:8787").replace(/\/$/, "");
const CODE_KEY = "pentimento.accessCode";

let accessCode = "";
try {
  accessCode = localStorage.getItem(CODE_KEY) || "";
} catch {}

export function getAccessCode() {
  return accessCode;
}
export function setAccessCode(code) {
  accessCode = code;
  try {
    localStorage.setItem(CODE_KEY, code);
  } catch {}
}

async function request(path, { method = "GET", body, json, raw } = {}) {
  const headers = {};
  if (accessCode) headers["X-Access-Code"] = accessCode;
  let payload = body;
  if (json !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(json);
  }
  const r = await fetch(API_BASE + path, { method, headers, body: payload });
  if (raw) {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r;
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
  return data;
}

export const api = {
  check: () => request("/check"),
  extract: (blob) => {
    const fd = new FormData();
    fd.append("image", blob, "image.jpg");
    return request("/extract", { method: "POST", body: fd });
  },
  expand: (payload) => request("/expand", { method: "POST", json: payload }),
  thread: (payload) => request("/thread", { method: "POST", json: payload }),
  weave: (payload) => request("/weave", { method: "POST", json: payload }), // [PILOT] P2
  fillTable: (payload) => request("/table/fill", { method: "POST", json: payload }),
  saveSession: (id, state) => request(`/session/${id}`, { method: "PUT", json: state }),
  loadSession: (id) => request(`/session/${id}`),
  loadImage: async (id) => {
    const r = await request(`/session/${id}/image`, { raw: true });
    return URL.createObjectURL(await r.blob());
  },
  deleteSession: (id) => request(`/session/${id}`, { method: "DELETE" }),
};

// Downscale before upload: keeps requests small and vision calls cheap.
export async function downscaleImage(file, maxSide = 1600) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; // flatten transparency
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  const blob = await new Promise((res) => canvas.toBlob(res, "image/jpeg", 0.9));
  return { blob, width: w, height: h };
}