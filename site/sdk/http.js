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
export async function appendAudit(db, service, event, now = Date.now(), session = null) {
  for (let attempt = 0; attempt < 3; attempt++) {
    // seq stays global to the service so the order of everything is one line; prev links each row to the last
    // row of the same owner session, so one owner's slice is a chain they can export and verify alone.
    const last = await db.prepare("SELECT seq FROM audit WHERE service = ? ORDER BY seq DESC LIMIT 1").bind(service).first();
    // `session = ?` never matches NULL in SQLite, so a row written without an owner session used to start a
    // new "genesis" link every time and broke the chain at the second such row. `session IS ?` is NULL-safe.
    const own = await db.prepare("SELECT hash FROM audit WHERE service = ? AND session IS ? ORDER BY seq DESC LIMIT 1").bind(service, session).first();
    const seq = last ? last.seq + 1 : 0, prev = own ? own.hash : "genesis";
    const ts = new Date(now).toISOString(), ev = JSON.stringify(event);
    const hash = await sha256hex(JSON.stringify({ service, seq, ts, event: ev, prev }));
    try { await db.prepare("INSERT INTO audit (service, seq, ts, event, prev, hash, session) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(service, seq, ts, ev, prev, hash, session).run(); return { seq, hash }; } catch { /* seq collision: retry */ }
  }
  throw new Error("audit append failed");
}
// Agent identity: an agent id is bound to exactly one key thumbprint. The session that bound it may rotate the
// key; any other session is refused, so one owner's agent cannot be issued credentials under another owner's id.
let agentsTableReady = false;
export async function ensureAgentsTable(db) {
  if (agentsTableReady) return;
  await db.prepare("CREATE TABLE IF NOT EXISTS agents (id TEXT PRIMARY KEY, session TEXT NOT NULL, thumb TEXT NOT NULL, created TEXT NOT NULL)").run();
  agentsTableReady = true;
}
export async function bindAgent(db, id, session, thumb, now = Date.now()) {
  await ensureAgentsTable(db);
  const row = await db.prepare("SELECT session, thumb FROM agents WHERE id = ?").bind(id).first();
  if (!row) {
    await db.prepare("INSERT OR IGNORE INTO agents (id, session, thumb, created) VALUES (?, ?, ?, ?)").bind(id, session, thumb, new Date(now).toISOString()).run();
    // INSERT OR IGNORE reports nothing about what it did, so read the row back: two concurrent first
    // registrations of the same id must not both be told they own it.
    const check = await db.prepare("SELECT session, thumb FROM agents WHERE id = ?").bind(id).first();
    if (!check || check.session !== session || check.thumb !== thumb) {
      return { ok: false, reason: "this agent id was claimed by another key or session" };
    }
    return { ok: true, bound: true };
  }
  if (row.thumb === thumb) return { ok: true, bound: false };
  if (row.session === session) {
    // The owner session that bound this id may rotate its key.
    await db.prepare("UPDATE agents SET thumb = ? WHERE id = ?").bind(thumb, id).run();
    return { ok: true, bound: false, rotated: true };
  }
  return { ok: false, reason: "this agent id is bound to a different key" };
}

// An owner reads the events of the session they proved, and nothing else. No session, no rows:
// the read fails closed instead of falling back to the whole chain.
export async function readAudit(db, service, limit = 50, session = null) {
  if (!session) return [];
  const { results } = await db.prepare("SELECT seq, ts, event, prev, hash FROM audit WHERE service = ? AND session = ? ORDER BY seq DESC LIMIT ?").bind(service, session, Math.min(Math.max(limit | 0, 1), 200)).all();
  return results.map((r) => ({ seq: r.seq, ts: r.ts, event: JSON.parse(r.event), prev: r.prev, hash: r.hash }));
}
// Verify every owner's chain on a service: rows grouped by session, each group checked as its own chain.
// Returns { ok, brokenAt, chains }.
export async function verifyAuditChains(service, rows) {
  const groups = new Map();
  for (const r of rows) {
    const k = r.session == null ? "" : String(r.session);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  // Rows written without an owner session cannot be attributed to anyone, so they are checked as their own
  // group and reported separately instead of being folded into the owner chains. A break there is still shown.
  const unowned = { rows: 0, intact: null, brokenAt: null };
  let chains = 0;
  for (const [k, group] of groups) {
    group.sort((a, b) => a.seq - b.seq);
    const v = await verifyAuditRows(service, group);
    if (k === "") { unowned.rows = group.length; unowned.intact = v.ok; unowned.brokenAt = v.brokenAt; continue; }
    chains++;
    if (!v.ok) return { ok: false, brokenAt: v.brokenAt, chains, unowned };
  }
  return { ok: true, brokenAt: null, chains, unowned };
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
