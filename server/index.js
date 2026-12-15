// Payment API + static file server.
//
//   node server/index.js
//
// Without OMISE_SECRET_KEY it runs in MOCK mode: fake QR codes and a
// "simulate payment" endpoint, so the whole flow can be tried locally.
// With a test key (skey_test_...) it talks to Omise test mode.

import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
loadEnv(path.join(ROOT, ".env"));

const PORT = Number(process.env.PORT) || 8787;
const OMISE_SECRET = process.env.OMISE_SECRET_KEY || "";
const MOCK = !OMISE_SECRET;
const OMISE_TEST = OMISE_SECRET.startsWith("skey_test_");
const TOKEN_SECRET = process.env.TOKEN_SECRET || (MOCK ? "dev-only-secret" : "");
if (!TOKEN_SECRET) {
  console.error("TOKEN_SECRET is required when OMISE_SECRET_KEY is set (see .env.example)");
  process.exit(1);
}

const PLANS = {
  single: { baht: Number(process.env.PRICE_SINGLE) || 29, days: 1, label: "ปลดล็อก HD รูปนี้" },
  pass: { baht: Number(process.env.PRICE_PASS) || 149, days: 30, label: "บัตรผ่าน 30 วัน" },
};

const DIST = path.join(ROOT, "dist");
const mockCharges = new Map();   // id -> { plan, imageId, status }

// ---------------------------------------------------------------------------
// tokens: base64url(json).hmac
// ---------------------------------------------------------------------------
const b64url = (buf) => Buffer.from(buf).toString("base64url");
const sign = (data) => crypto.createHmac("sha256", TOKEN_SECRET).update(data).digest("base64url");

function makeToken(payload) {
  const body = b64url(JSON.stringify(payload));
  return `${body}.${sign(body)}`;
}

function readToken(token) {
  if (typeof token !== "string" || token.length > 1000) return null;
  const [body, mac] = token.split(".");
  if (!body || !mac) return null;
  const expected = sign(body);
  if (mac.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString());
    return p.exp > Date.now() ? p : null;
  } catch {
    return null;
  }
}

function grant(chargeId, plan, imageId) {
  const exp = Date.now() + PLANS[plan].days * 86400_000;
  const payload = { cid: chargeId, plan, exp, ...(plan === "single" ? { imageId } : {}) };
  return { token: makeToken(payload), ...payload };
}

// ---------------------------------------------------------------------------
// Omise
// ---------------------------------------------------------------------------
const omiseAuth = "Basic " + Buffer.from(OMISE_SECRET + ":").toString("base64");

async function omise(method, pathname, form) {
  const res = await fetch("https://api.omise.co" + pathname, {
    method,
    headers: {
      Authorization: omiseAuth,
      ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
    },
    body: form ? new URLSearchParams(form) : undefined,
  });
  const json = await res.json();
  if (json.object === "error") throw new Error(`Omise: ${json.code} ${json.message}`);
  return json;
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------
function send(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(data));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > 10_000) { reject(new Error("body too large")); req.destroy(); }
      else chunks.push(c);
    });
    req.on("end", () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks)) : {}); }
      catch { reject(new Error("invalid JSON")); }
    });
    req.on("error", reject);
  });
}

const CHARGE_ID = /^(chrg_[A-Za-z0-9_]+|mock_[a-f0-9]+)$/;
const IMAGE_ID = /^[A-Za-z0-9-]{8,64}$/;

// ---------------------------------------------------------------------------
// routes
// ---------------------------------------------------------------------------
async function api(req, res, url) {
  const p = url.pathname;

  if (req.method === "GET" && p === "/api/config") {
    return send(res, 200, {
      mode: MOCK ? "mock" : OMISE_TEST ? "test" : "live",
      prices: { single: PLANS.single.baht, pass: PLANS.pass.baht },
    });
  }

  if (req.method === "POST" && p === "/api/checkout") {
    const { plan, imageId } = await readJson(req);
    if (!PLANS[plan]) return send(res, 400, { error: "unknown plan" });
    if (plan === "single" && !IMAGE_ID.test(imageId || "")) return send(res, 400, { error: "imageId required" });
    const amount = PLANS[plan].baht;

    if (MOCK) {
      const id = "mock_" + crypto.randomBytes(8).toString("hex");
      mockCharges.set(id, { plan, imageId, status: "pending" });
      return send(res, 200, { id, amount, qr: `/api/checkout/${id}/qr` });
    }
    const charge = await omise("POST", "/charges", {
      amount: String(amount * 100),          // satang
      currency: "thb",
      "source[type]": "promptpay",
      "metadata[plan]": plan,
      "metadata[imageId]": plan === "single" ? imageId : "",
      description: PLANS[plan].label,
    });
    return send(res, 200, { id: charge.id, amount, qr: `/api/checkout/${charge.id}/qr` });
  }

  let m = p.match(/^\/api\/checkout\/([^/]+)(\/qr)?$/);
  if (req.method === "GET" && m) {
    const id = m[1];
    if (!CHARGE_ID.test(id)) return send(res, 400, { error: "bad id" });

    if (m[2]) {   // QR image
      if (MOCK) {
        res.writeHead(200, { "Content-Type": "image/svg+xml" });
        return res.end(mockQrSvg(id));
      }
      const charge = await omise("GET", `/charges/${id}`);
      const uri = charge.source?.scannable_code?.image?.download_uri;
      if (!uri) return send(res, 404, { error: "no QR" });
      const img = await fetch(uri, { headers: { Authorization: omiseAuth } });
      res.writeHead(img.status, { "Content-Type": img.headers.get("content-type") || "image/svg+xml" });
      return res.end(Buffer.from(await img.arrayBuffer()));
    }

    // status
    if (MOCK) {
      const c = mockCharges.get(id);
      if (!c) return send(res, 404, { error: "not found" });
      if (c.status !== "successful") return send(res, 200, { status: c.status });
      return send(res, 200, { status: "successful", ...grant(id, c.plan, c.imageId) });
    }
    const charge = await omise("GET", `/charges/${id}`);
    if (charge.status !== "successful") return send(res, 200, { status: charge.status });
    const plan = charge.metadata?.plan;
    if (!PLANS[plan]) return send(res, 500, { error: "charge has no plan" });
    return send(res, 200, { status: "successful", ...grant(id, plan, charge.metadata?.imageId) });
  }

  // Simulate a payment: mock mode, or Omise TEST mode (mark_as_paid). Never live.
  m = p.match(/^\/api\/dev\/pay\/([^/]+)$/);
  if (req.method === "POST" && m && (MOCK || OMISE_TEST)) {
    const id = m[1];
    if (!CHARGE_ID.test(id)) return send(res, 400, { error: "bad id" });
    if (MOCK) {
      const c = mockCharges.get(id);
      if (!c) return send(res, 404, { error: "not found" });
      c.status = "successful";
    } else {
      await omise("POST", `/charges/${id}/mark_as_paid`);
    }
    return send(res, 200, { ok: true });
  }

  if (req.method === "POST" && p === "/api/verify") {
    const { token } = await readJson(req);
    const payload = readToken(token);
    return send(res, 200, payload ? { valid: true, ...payload } : { valid: false });
  }

  return send(res, 404, { error: "not found" });
}

function mockQrSvg(id) {
  // Not a real QR code: a deterministic pattern so the UI has something to show.
  const h = crypto.createHash("sha256").update(id).digest();
  let cells = "";
  for (let y = 0; y < 21; y++) for (let x = 0; x < 21; x++) {
    const corner = (x < 7 && y < 7) || (x > 13 && y < 7) || (x < 7 && y > 13);
    const on = corner
      ? (x % 6 === 0 || y % 6 === 0 || (x % 14 > 1 && x % 14 < 5 && y % 14 > 1 && y % 14 < 5))
      : (h[(y * 21 + x) % 32] >> (x % 8)) & 1;
    if (on) cells += `<rect x="${x}" y="${y}" width="1" height="1"/>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 25 29"><rect x="-2" y="-2" width="25" height="29" fill="#fff"/><g fill="#111">${cells}</g><text x="10.5" y="25.5" font-size="2.4" text-anchor="middle" fill="#c00" font-family="sans-serif">MOCK – ไม่ใช่ QR จริง</text></svg>`;
}

// ---------------------------------------------------------------------------
// static files (production: serves the Vite build in dist/)
// ---------------------------------------------------------------------------
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".wasm": "application/wasm", ".svg": "image/svg+xml",
  ".png": "image/png", ".xml": "application/xml", ".txt": "text/plain; charset=utf-8", ".ico": "image/x-icon", ".json": "application/json",
};

function serveStatic(req, res, url) {
  if (!fs.existsSync(DIST)) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("dist/ not found: run `npm run build`, or use `npm run dev` for development.");
  }
  let file = path.join(DIST, decodeURIComponent(url.pathname));
  if (!file.startsWith(DIST + path.sep) && file !== DIST) { res.writeHead(403); return res.end(); }
  // landing pages are dist/<slug>/index.html; /<slug> redirects to /<slug>/
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) {
    if (fs.existsSync(path.join(file, "index.html")) && !url.pathname.endsWith("/")) {
      res.writeHead(301, { Location: url.pathname + "/" + url.search });
      return res.end();
    }
    file = path.join(file, "index.html");
  }
  if (!fs.existsSync(file)) file = path.join(DIST, "index.html");
  res.writeHead(200, {
    "Content-Type": TYPES[path.extname(file)] || "application/octet-stream",
    "Cache-Control": file.includes(`${path.sep}assets${path.sep}`) ? "public, max-age=31536000, immutable" : "no-cache",
  });
  fs.createReadStream(file).pipe(res);
}

// ---------------------------------------------------------------------------
http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  try {
    if (url.pathname.startsWith("/api/")) await api(req, res, url);
    else serveStatic(req, res, url);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) send(res, 500, { error: "server error" });
    else res.end();
  }
}).on("error", (err) => {
  if (err.code === "EADDRINUSE") {
    console.error(`\nพอร์ต ${PORT} ถูกใช้อยู่แล้ว — อาจมี API server อีกตัวรันอยู่ (เปิด http://localhost:${PORT}/api/config เพื่อเช็ค)`);
    console.error(`ปิดตัวเดิมก่อน หรือรันบนพอร์ตอื่น เช่น  $env:PORT=8788; npm run api  (แล้วแก้พอร์ตใน vite.config.js ให้ตรงกัน)\n`);
    process.exit(1);
  }
  throw err;
}).listen(PORT, () => {
  console.log(`API on http://localhost:${PORT}  (mode: ${MOCK ? "MOCK" : OMISE_TEST ? "Omise TEST" : "Omise LIVE"})`);
});

function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
