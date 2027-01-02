// Service-side authorization boundary for a demo service (Passport Travel, Passport Documents).
// Enforcement happens here, on the service's own origin, not in the caller's browser.
import { verifyHttpRequest, verifyOwnerProof } from "./protocol.js";
import { json, corsHeaders, RateLimiter, clientKey, readJson, appendAudit, readAudit, verifyAuditChains } from "./http.js";

const SESSION_ID = /^[A-Za-z0-9_-]{8,64}$/;

const jwksCache = { at: 0, value: null, url: "" };

export function createService({ id, name, catalog, resources, issuerUrl, allowedOrigins, fetchImpl = fetch, rateLimit = 60 }) {
  const limiter = new RateLimiter(rateLimit);

  async function getIssuerJwks(now) {
    const url = `${issuerUrl}/api/jwks`;
    if (jwksCache.value && jwksCache.url === url && now - jwksCache.at < 300000) return jwksCache.value;
    let r;
    try { r = await fetchImpl(url, { headers: { accept: "application/json" } }); }
    catch (e) { const err = new Error("issuer JWKS fetch failed: " + String(e && e.message || e).slice(0, 80)); err.code = "JWKS_FETCH"; throw err; }
    if (!r.ok) { const err = new Error("issuer JWKS unavailable"); err.code = "JWKS_HTTP_" + r.status; throw err; }
    const v = await r.json();
    if (!Array.isArray(v.keys)) throw new Error("bad JWKS");
    Object.assign(jwksCache, { at: now, value: v, url });
    return v;
  }
  // Revocation is checked live on every request (no cache), so a revoke takes effect on the next call.
  // A successful response is not enough: it has to be a well-formed answer for this credential. A body without
  // an explicit boolean, or one that answers for a different jti, is treated as unavailable so the request fails
  // closed instead of reading as "not revoked".
  async function isRevoked(jti) {
    try {
      const r = await fetchImpl(`${issuerUrl}/api/status?jti=${encodeURIComponent(jti)}`);
      if (!r.ok) return "unavailable";
      let v;
      try { v = await r.json(); } catch { return "unavailable"; }
      if (!v || typeof v !== "object" || typeof v.revoked !== "boolean" || v.jti !== jti) return "unavailable";
      return v.revoked;
    } catch { return "unavailable"; }
  }

  // The audit log names agents, capabilities and scopes: the owner signs a read. The owner's public key comes from the
  // issuer's session table, which this deployment shares (see docs/THREAT_MODEL.md). With a separate database it fails closed.
  async function owner(request, db, raw, now) {
    const sid = request.headers.get("x-session") || "", proof = request.headers.get("x-owner-proof") || "";
    if (!SESSION_ID.test(sid) || proof.length < 20 || proof.length > 2000) return null;
    const row = await db.prepare("SELECT owner_jwk FROM sessions WHERE id = ?").bind(sid).first();
    if (!row) return null;
    const ok = await verifyOwnerProof(proof, {
      ownerJwk: JSON.parse(row.owner_jwk), sessionId: sid, method: request.method, url: request.url, body: raw, now,
      claimNonce: async (jti, exp) => {
        const r = await db.prepare("INSERT OR IGNORE INTO nonces (service, jti, exp) VALUES (?, ?, ?)").bind(id + ":owner", jti, exp).run();
        return (r.meta?.changes ?? r.changes) === 1;
      },
    });
    return ok ? sid : null;
  }

  return async function handle(request, env = {}) {
    const url = new URL(request.url);
    const now = env.now ?? Date.now();
    const cors = corsHeaders(request, allowedOrigins);
    const reply = (body, status = 200) => json(body, status, cors);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (!limiter.allow(clientKey(request), now)) return reply({ error: "rate_limited", reason: "too many requests, slow down" }, 429);
    const db = env.DB;
    if (!db) return reply({ error: "misconfigured", reason: "database binding missing" }, 500);

    try {
      if (request.method === "GET" && url.pathname === "/api/info") {
        return reply({ service: id, name, audience: url.origin, issuer: issuerUrl, capabilities: catalog, enforcement: "Requests are verified on this service's own origin: signature, issuer, audience, expiry, revocation, holder binding, replay, capability, scope and human-approval claim. Deny by default.", synthetic: true });
      }
      if (request.method === "GET" && url.pathname === "/api/audit") {
        const sid = await owner(request, db, "", now);
        if (!sid) return reply({ error: "unauthorized", reason: "owner proof required to read the audit log" }, 401);
        return reply({ service: id, events: await readAudit(db, id, Number(url.searchParams.get("limit")) || 50, sid) });
      }
      // Public proof that the decision log is intact: length, first and last hash, and the result of re-checking it.
      // It carries no agent, capability, scope or decision detail.
      if (request.method === "GET" && url.pathname === "/api/chain") {
        const { results } = await db.prepare("SELECT seq, ts, event, prev, hash, session FROM audit WHERE service = ? ORDER BY seq ASC LIMIT 5000").bind(id).all();
        const rows = results.map((r) => ({ ...r, event: JSON.parse(r.event) }));
        const totalRow = await db.prepare("SELECT COUNT(*) AS n FROM audit WHERE service = ?").bind(id).first();
        const total = Number(totalRow?.n ?? rows.length);
        const firstSeq = rows.length ? rows[0].seq : null, lastSeq = rows.length ? rows[rows.length - 1].seq : null;
        const coverage = rows.length >= total ? "full" : "partial";
        const check = await verifyAuditChains(id, rows);
        return reply({
          service: id,
          length: rows.length,
          total,
          firstSeq,
          lastSeq,
          coverage,
          chains: check.chains,
          valid: check.ok,
          // Owner chains and unowned rows are reported apart: a row with no owner cannot be verified as
          // anyone's chain, and folding it into `valid` would hide which part actually failed.
          unowned: check.unowned,
          note: "Public proof only. Which agent asked for what is in the owner-only log.",
          checked: new Date(now).toISOString(),
        });
      }
      if (request.method === "POST" && url.pathname === "/api/invoke") {
        // The decision belongs to the owner session that holds the credential: resolved from the credential's jti,
        // never taken from the request. An unknown jti (a forged or unparsable request) has no owner and is not
        // shown to anyone.
        const sessionOf = async (jti) => {
          if (!jti) return null;
          const r = await db.prepare("SELECT session FROM credentials WHERE jti = ?").bind(jti).first();
          return r ? r.session : null;
        };
        const { text, value } = await readJson(request);
        const auth = request.headers.get("authorization") || "";
        const token = auth.startsWith("AgentPassport ") ? auth.slice(14).trim() : "";
        const result = await verifyHttpRequest(token, {
          issuerUrl, audience: url.origin, method: "POST", url: request.url, body: text, now, catalog,
          getIssuerJwks: () => getIssuerJwks(now),
          isRevoked: (jti) => isRevoked(jti),
          claimNonce: async (jti, expSec) => {
            await db.prepare("DELETE FROM nonces WHERE exp < ?").bind(Math.floor(now / 1000)).run();
            const r = await db.prepare("INSERT OR IGNORE INTO nonces (service, jti, exp) VALUES (?, ?, ?)").bind(id, jti, expSec).run();
            return (r.meta?.changes ?? r.changes) === 1;
          },
        });
        const claims = result.claims || {};
        const ev = { decision: result.allowed ? "allow" : "deny", reason: result.reason, agent: claims.sub || null, cap: result.capability || null, scope: result.scope || null, jti: claims.jti || null };
        if (result.allowed && (value.capability !== result.capability || value.scope !== result.scope)) {
          ev.decision = "deny"; ev.reason = "body does not match signed capability and scope";
          await appendAudit(db, id, ev, now, await sessionOf(ev.jti));
          return reply({ allowed: false, reason: ev.reason, steps: [...result.steps, { step: "body consistency", ok: false, detail: ev.reason }] }, 400);
        }
        const audit = await appendAudit(db, id, ev, now, await sessionOf(ev.jti));
        if (!result.allowed) return reply({ allowed: false, reason: result.reason, steps: result.steps, auditSeq: audit.seq }, result.status);
        const data = resources[result.capability](result.scope, value.params || {});
        return reply({ allowed: true, reason: "granted", steps: result.steps, data, auditSeq: audit.seq, synthetic: true });
      }
      return reply({ error: "not_found" }, 404);
    } catch (e) {
      return reply({ error: "request_failed", reason: e.status ? e.message : "internal error" }, e.status || 500);
    }
  };
}

export const resetCachesForTests = () => { jwksCache.value = null; };
