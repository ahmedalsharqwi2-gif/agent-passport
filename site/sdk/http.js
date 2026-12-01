// Small shared helpers for the service and issuer handlers (D1-style db, CORS, rate limit, audit chain).
import { sha256hex } from "./protocol.js";

export const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers } });

export function corsHeaders(request, allowedOrigins) {
  const origin = request.headers.get("origin");
  const h = { vary: "Origin" };
  if (origin && allowedOrigins.includes(origin)) {
    h["access-control-allow-origin"] = origin;
    h["access-control-allow-headers"] = "authorization, content-type, x-session, x-owner-proof";
    h["access-control-allow-methods"] = "GET, POST, OPTIONS";
    h["access-control-max-age"] = "600";
  }
  return h;
}

// Best-effort per-isolate limiter. Workers isolates are not shared, so this is a speed bump, not a guarantee.
export class RateLimiter {
  constructor(limit = 60, windowMs = 60000) { this.limit = limit; this.windowMs = windowMs; this.hits = new Map(); }
  allow(key, now = Date.now()) {
    const list = (this.hits.get(key) || []).filter((t) => now - t < this.windowMs);
    if (list.length >= this.limit) { this.hits.set(key, list); return false; }
    list.push(now); this.hits.set(key, list);
    if (this.hits.size > 5000) this.hits.clear();
    return true;
  }
}

export const clientKey = (request) => request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for") || "local";

export async function readJson(request, maxBytes = 8192) {
  return parseBody(await request.text(), maxBytes);
}
export function parseBody(text, maxBytes = 8192) {
  if (text.length > maxBytes) throw Object.assign(new Error("body too large"), { status: 413 });
  let value = {};
  if (text) { try { value = JSON.parse(text); } catch { throw Object.assign(new Error("invalid JSON"), { status: 400 }); } }
  return { text, value };
}

// Hash-chained audit rows in D1: audit(service, seq, ts, event, prev, hash)
export async function appendAudit(db, service, event, now = Date.now()) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const last = await db.prepare("SELECT seq, hash FROM audit WHERE service = ? ORDER BY seq DESC LIMIT 1").bind(service).first();
    const seq = last ? last.seq + 1 : 0, prev = last ? last.hash : "genesis";
    const ts = new Date(now).toISOString(), ev = JSON.stringify(event);
    const hash = await sha256hex(JSON.stringify({ service, seq, ts, event: ev, prev }));
    try { await db.prepare("INSERT INTO audit (service, seq, ts, event, prev, hash) VALUES (?, ?, ?, ?, ?, ?)").bind(service, seq, ts, ev, prev, hash).run(); return { seq, hash }; } catch { /* seq collision: retry */ }
  }
  throw new Error("audit append failed");
}
export async function readAudit(db, service, limit = 50) {
  const { results } = await db.prepare("SELECT seq, ts, event, prev, hash FROM audit WHERE service = ? ORDER BY seq DESC LIMIT ?").bind(service, Math.min(Math.max(limit | 0, 1), 200)).all();
  return results.map((r) => ({ seq: r.seq, ts: r.ts, event: JSON.parse(r.event), prev: r.prev, hash: r.hash }));
}
// Verify a (possibly exported) chain in ascending order. Returns { ok, brokenAt }.
export async function verifyAuditRows(service, rows) {
  let prev = null;
  for (const r of rows) {
    if (prev !== null && r.prev !== prev) return { ok: false, brokenAt: r.seq };
    const hash = await sha256hex(JSON.stringify({ service, seq: r.seq, ts: r.ts, event: JSON.stringify(r.event), prev: r.prev }));
    if (hash !== r.hash) return { ok: false, brokenAt: r.seq };
    prev = r.hash;
  }
  return { ok: true };
}
