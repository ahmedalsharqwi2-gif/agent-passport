// AgentPassport issuer API: sessions, credential issuance, human approvals, revocation, status, audit.
// The signing key is a Cloudflare secret (ISSUER_PRIVATE_JWK). Only the public JWK is ever served.
import { importJWK } from "../vendor/jose/index.js";
import { issueBoundCredential, publicOnly, thumbprint, verifyOwnerProof, verifyAgentProof, ALG } from "./protocol.js";
import { createHosted } from "./hosted.js";
import { createModelProxy, modelsReply } from "./modelproxy.js";
import { ALL_CAPABILITIES, MAX_TTL_SECONDS } from "./catalog.js";
import { json, corsHeaders, RateLimiter, clientKey, parseBody, appendAudit, readAudit, bindAgent, verifyAuditChains } from "./http.js";

const ID = /^[A-Za-z0-9_-]{8,64}$/;
// How long a claim may sit in 'claiming' before a retry takes it over. Long enough for one issuance, short
// enough that a request killed mid-flight does not burn the approval.
const CLAIM_LEASE_MS = 120000;

export function createIssuer({ issuerUrl, allowedOrigins = [], allowedAudiences, rateLimit = 120, modelImpl, catalog = ALL_CAPABILITIES }) {
  const limiter = new RateLimiter(rateLimit);
  let keyCache = null;
  let healthCache = { at: 0, body: null };
  let chainCache = { at: 0, body: null };

  // Constant-time compare for the optional owner gate on session registration.
  function secretMatches(given, expected) {
    if (!given || given.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
    return diff === 0;
  }

  // Same-origin status for the page's pills. The page must not contact a partner site
  // before the visitor agrees (Stage 1 check page.partner), so the issuer asks the
  // services itself and the page reads one same-origin answer.
  async function healthReport(now) {
    if (healthCache.body && now - healthCache.at < 30000) return healthCache.body;
    const probe = async (origin) => {
      try {
        const r = await fetch(String(origin).replace(/\/+$/, "") + "/api/info", { signal: AbortSignal.timeout(2500) });
        return { origin, ok: r.ok, status: r.ok ? "online" : "HTTP " + r.status };
      } catch { return { origin, ok: false, status: "unreachable" }; }
    };
    const body = { issuer: "online", services: await Promise.all(allowedAudiences().map(probe)), checked: new Date(now).toISOString() };
    healthCache = { at: now, body };
    return body;
  }

  async function signer(env) {
    if (keyCache) return keyCache;
    const jwk = JSON.parse(env.ISSUER_PRIVATE_JWK);
    const pub = publicOnly(jwk);
    const kid = await thumbprint(pub);
    keyCache = { key: await importJWK(jwk, ALG), kid, jwks: { keys: [{ ...pub, kid, alg: ALG, use: "sig" }] } };
    return keyCache;
  }

  async function owner(request, db, raw, now) {
    const sid = request.headers.get("x-session") || "", proof = request.headers.get("x-owner-proof") || "";
    if (!ID.test(sid) || proof.length < 20 || proof.length > 2000) return null;
    const row = await db.prepare("SELECT owner_jwk FROM sessions WHERE id = ?").bind(sid).first();
    if (!row) return null;
    const ok = await verifyOwnerProof(proof, {
      ownerJwk: JSON.parse(row.owner_jwk), sessionId: sid, method: request.method, url: request.url, body: raw, now,
      claimNonce: async (jti, exp) => {
        await db.prepare("DELETE FROM nonces WHERE exp < ?").bind(Math.floor(now / 1000)).run();
        const r = await db.prepare("INSERT OR IGNORE INTO nonces (service, jti, exp) VALUES ('issuer', ?, ?)").bind(jti, exp).run();
        return (r.meta?.changes ?? r.changes) === 1;
      },
    });
    return ok ? sid : null;
  }

  function validateCaps(caps) {
    if (!Array.isArray(caps) || caps.length < 1 || caps.length > 5) return "capabilities must be a list of 1 to 5";
    for (const c of caps) {
      const def = catalog[c?.name];
      if (!def) return `unknown capability ${String(c?.name).slice(0, 40)}`;
      if (!Array.isArray(c.scopes) || c.scopes.length < 1 || c.scopes.some((s) => !def.scopes.includes(s))) return `scope not offered for ${c.name}`;
    }
    return null;
  }
  const sensitive = (caps) => caps.some((c) => catalog[c.name].sensitive.some((s) => c.scopes.includes(s)));
  const validAgentJwk = (j) => j && j.kty === "OKP" && j.crv === "Ed25519" && typeof j.x === "string" && j.x.length === 43 && j.d === undefined;

  async function issue(env, db, { session, agentJwk, audience, caps, ttl, approval, subject, now }) {
    const s = await signer(env);
    const cred = await issueBoundCredential({ issuer: issuerUrl, issuerKey: s.key, issuerKid: s.kid, subject, agentJwk, audience, capabilities: caps, ttlSeconds: ttl, approval, now });
    const claims = JSON.parse(atob(cred.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    await db.prepare("INSERT INTO credentials (jti, session, sub, aud, caps, exp, created) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(claims.jti, session, subject, audience, JSON.stringify(caps), claims.exp, new Date(now).toISOString()).run();
    await appendAudit(db, "issuer", { decision: "issue", agent: subject, aud: audience, jti: claims.jti, caps, approved: !!approval }, now, session);
    return { credential: cred, jti: claims.jti, exp: claims.exp };
  }

  const hosted = createHosted({ issuerUrl, allowedAudiences, modelImpl });
  const modelRouter = createModelProxy();

  async function handle(request, env = {}) {
    const url = new URL(request.url), now = env.now ?? Date.now();
    const cors = corsHeaders(request, allowedOrigins);
    const reply = (b, st = 200) => json(b, st, cors);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (!limiter.allow(clientKey(request), now)) return reply({ error: "rate_limited" }, 429);
    if (request.method === "GET" && url.pathname === "/api/health") return reply(await healthReport(now));
    const db = env.DB;
    if (!db || !env.ISSUER_PRIVATE_JWK) return reply({ error: "misconfigured", reason: "issuer is not configured" }, 500);
    const p = url.pathname, m = request.method;
    const raw = m === "POST" ? await request.text() : "";
    try {
      if (m === "GET" && p === "/api/jwks") return reply((await signer(env)).jwks);
      if (m === "GET" && p === "/api/status") {
        const jti = url.searchParams.get("jti") || "";
        if (!ID.test(jti) && !/^[0-9a-f-]{36}$/.test(jti)) return reply({ error: "bad_jti" }, 400);
        const r = await db.prepare("SELECT 1 AS x FROM revocations WHERE jti = ?").bind(jti).first();
        return reply({ jti, revoked: !!r });
      }
      // The audit log names every agent, the capabilities it was granted and every approval. The caller proves
      // an owner key, and then reads only the events of the session that key belongs to.
      if (m === "GET" && p === "/api/audit") {
        const sid = await owner(request, db, raw, now);
        if (!sid) return reply({ error: "unauthorized", reason: "owner proof required to read the audit log" }, 401);
        return reply({ service: "issuer", events: await readAudit(db, "issuer", Number(url.searchParams.get("limit")) || 50, sid) });
      }
      // Public proof that the decision log is intact: length, first and last hash, and the result of re-checking
      // it. It carries no agent, capability, scope or decision detail.
      if (m === "GET" && p === "/api/chain") {
        if (chainCache.body && now - chainCache.at < 30000) return reply(chainCache.body);
        const { results } = await db.prepare("SELECT seq, ts, event, prev, hash, session FROM audit WHERE service = 'issuer' ORDER BY seq ASC LIMIT 5000").all();
        const rows = results.map((r) => ({ ...r, event: JSON.parse(r.event) }));
        const check = await verifyAuditChains("issuer", rows);
        const body = { service: "issuer", length: rows.length, chains: check.chains, valid: check.ok, note: "Public proof only. Which agent asked for what is in the owner-only log.", checked: new Date(now).toISOString() };
        chainCache = { at: now, body };
        return reply(body);
      }

      // Publisher-funded model router (spec §4). The page calls this with no key; the
      // project key is added here. A visitor's own key goes to llm_router.byok_router.
      if (m === "GET" && p === "/api/llm/v1/models") return reply(modelsReply(env));
      if (m === "POST" && p === "/api/llm/v1/chat/completions") return modelRouter({ request, env, db, raw, reply, cors });

      if (m === "POST" && p === "/api/session") {
        // Optional owner gate. With OWNER_SESSION_SECRET set, only a caller holding the secret can register a
        // session. The public demo leaves it unset so a visitor can try the site; the audit read is scoped by
        // session either way, so a session registered by a stranger reads no events but its own.
        const gate = env.OWNER_SESSION_SECRET;
        if (gate && !secretMatches(request.headers.get("x-owner-secret") || "", String(gate))) return reply({ error: "unauthorized", reason: "owner session registration requires the owner secret" }, 401);
        const { value } = { value: parseBody(raw).value };
        if (!ID.test(value.sessionId || "") || !validAgentJwk(value.ownerJwk)) return reply({ error: "bad_request", reason: "sessionId and a public Ed25519 ownerJwk are required" }, 400);
        const r = await db.prepare("INSERT OR IGNORE INTO sessions (id, owner_jwk, created) VALUES (?, ?, ?)").bind(value.sessionId, JSON.stringify(publicOnly(value.ownerJwk)), new Date(now).toISOString()).run();
        const created = (r.meta?.changes ?? r.changes) === 1;
        if (created) await appendAudit(db, "issuer", { decision: "session", session: value.sessionId.slice(0, 8) }, now, value.sessionId);
        return reply({ ok: true, created }, created ? 201 : 200);
      }

      if (m === "POST" && p === "/api/credentials") {
        const { value } = { value: parseBody(raw).value };
        const sid = await owner(request, db, raw, now);
        if (!sid) return reply({ error: "unauthorized", reason: "missing or invalid owner proof" }, 401);
        if (!validAgentJwk(value.agentJwk)) return reply({ error: "bad_request", reason: "agentJwk must be a public Ed25519 JWK" }, 400);
        if (!ID.test(value.agentId || "")) return reply({ error: "bad_request", reason: "agentId" }, 400);
        if (!allowedAudiences().includes(value.audience)) return reply({ error: "bad_audience", reason: "audience is not a registered service" }, 400);
        const bad = validateCaps(value.capabilities);
        if (bad) return reply({ error: "bad_capabilities", reason: bad }, 400);
        const ttl = Math.min(Math.max(Number(value.ttlSeconds) || 300, 5), MAX_TTL_SECONDS);
        const agentJwk = publicOnly(value.agentJwk);
        // An agent id belongs to one key and one owner session. Another session cannot issue under it.
        const agentThumb = await thumbprint(agentJwk);
        const binding = await bindAgent(db, value.agentId, sid, agentThumb, now);
        if (!binding.ok) return reply({ error: "agent_id_taken", reason: binding.reason }, 409);
        if (sensitive(value.capabilities)) {
          const id = crypto.randomUUID();
          await db.prepare("INSERT INTO approvals (id, session, agent_id, agent_thumb, audience, caps, ttl, status, created) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)").bind(id, sid, value.agentId, agentThumb, value.audience, JSON.stringify(value.capabilities), ttl, new Date(now).toISOString()).run();
          await appendAudit(db, "issuer", { decision: "approval_requested", agent: value.agentId, aud: value.audience, caps: value.capabilities, approvalId: id }, now, sid);
          return reply({ status: "pending_approval", approvalId: id }, 202);
        }
        return reply({ status: "issued", ...(await issue(env, db, { session: sid, agentJwk, audience: value.audience, caps: value.capabilities, ttl, subject: value.agentId, now })) }, 201);
      }

      if (m === "GET" && p === "/api/credentials") {
        const sid = await owner(request, db, raw, now);
        if (!sid) return reply({ error: "unauthorized" }, 401);
        const { results } = await db.prepare("SELECT c.jti, c.sub, c.aud, c.caps, c.exp, (r.jti IS NOT NULL) AS revoked FROM credentials c LEFT JOIN revocations r ON r.jti = c.jti WHERE c.session = ? ORDER BY c.created DESC LIMIT 100").bind(sid).all();
        return reply({ credentials: results.map((r) => ({ ...r, caps: JSON.parse(r.caps), revoked: !!r.revoked })) });
      }

      if (m === "GET" && p === "/api/approvals") {
        const sid = await owner(request, db, raw, now);
        if (!sid) return reply({ error: "unauthorized" }, 401);
        const { results } = await db.prepare("SELECT id, agent_id, audience, caps, status, created FROM approvals WHERE session = ? ORDER BY created DESC LIMIT 50").bind(sid).all();
        return reply({ approvals: results.map((r) => ({ ...r, caps: JSON.parse(r.caps) })) });
      }
      let mm;
      if (m === "GET" && (mm = p.match(/^\/api\/approvals\/([0-9a-f-]{36})$/))) {
        // The status of a request belongs to the owner session that made it.
        const sid = await owner(request, db, raw, now);
        if (!sid) return reply({ error: "unauthorized", reason: "owner proof required to read an approval" }, 401);
        const r = await db.prepare("SELECT status FROM approvals WHERE id = ? AND session = ?").bind(mm[1], sid).first();
        return r ? reply({ id: mm[1], status: r.status }) : reply({ error: "not_found" }, 404);
      }
      if (m === "POST" && (mm = p.match(/^\/api\/approvals\/([0-9a-f-]{36})\/decision$/))) {
        const sid = await owner(request, db, raw, now);
        if (!sid) return reply({ error: "unauthorized", reason: "only the owner session can decide" }, 401);
        const { value } = { value: parseBody(raw).value };
        const row = await db.prepare("SELECT * FROM approvals WHERE id = ? AND session = ?").bind(mm[1], sid).first();
        if (!row) return reply({ error: "not_found" }, 404);
        if (row.status !== "pending") return reply({ error: "conflict", reason: `already ${row.status}` }, 409);
        let caps = JSON.parse(row.caps), decision = value.decision;
        if (!["approve", "reject"].includes(decision)) return reply({ error: "bad_request" }, 400);
        if (decision === "approve" && Array.isArray(value.limitScopes)) {
          // limits can only narrow
          caps = caps.map((c) => ({ name: c.name, scopes: c.scopes.filter((s) => value.limitScopes.includes(`${c.name}:${s}`)) })).filter((c) => c.scopes.length);
          if (!caps.length) decision = "reject";
        }
        const status = decision === "approve" ? "approved" : "rejected";
        await db.prepare("UPDATE approvals SET status = ?, caps = ?, decided = ? WHERE id = ?").bind(status, JSON.stringify(caps), new Date(now).toISOString(), row.id).run();
        await appendAudit(db, "issuer", { decision: status === "approved" ? "human_approve" : "human_reject", approvalId: row.id, agent: row.agent_id, caps }, now, sid);
        return reply({ id: row.id, status, caps });
      }
      if (m === "POST" && p === "/api/credentials/claim") {
        const { value } = { value: parseBody(raw).value };
        const row = await db.prepare("SELECT * FROM approvals WHERE id = ?").bind(String(value.approvalId || "")).first();
        if (!row) return reply({ error: "not_found" }, 404);
        if (!validAgentJwk(value.agentJwk) || await thumbprint(publicOnly(value.agentJwk)) !== row.agent_thumb) return reply({ error: "forbidden", reason: "key does not match the approved agent" }, 403);
        // Approvals created before agent ids were bound get bound here, and a conflict still fails closed.
        const claimed = await bindAgent(db, row.agent_id, row.session, row.agent_thumb, now);
        if (!claimed.ok) return reply({ error: "agent_id_taken", reason: claimed.reason }, 409);
        if (row.status === "pending") return reply({ status: "pending_approval" }, 202);
        if (row.status === "rejected") return reply({ status: "rejected", reason: "the human rejected this request" }, 403);
        // A credential already issued for this approval is handed back, so a lost response is recoverable.
        if (row.status === "claimed" && row.credential) {
          if (row.cred_exp && row.cred_exp * 1000 <= now) return reply({ error: "conflict", reason: "the credential for this approval has expired" }, 409);
          return reply({ status: "issued", credential: row.credential, jti: row.jti, exp: row.cred_exp, recovered: true }, 200);
        }
        if (row.status === "claimed") return reply({ error: "conflict", reason: "this approval was claimed and its credential is no longer available" }, 409);
        // A claim that died mid-flight is taken over once its lease runs out; a live one is not doubled.
        const stale = row.status === "claiming" && (!row.claim_started || now - Date.parse(row.claim_started) > CLAIM_LEASE_MS);
        if (row.status !== "approved" && !stale) return reply({ error: "conflict", reason: "another claim is in progress, retry shortly" }, 409);
        const lock = await db.prepare("UPDATE approvals SET status = 'claiming', claim_started = ? WHERE id = ? AND status = ?").bind(new Date(now).toISOString(), row.id, row.status).run();
        if ((lock.meta?.changes ?? lock.changes) !== 1) return reply({ error: "conflict", reason: "another claim is in progress, retry shortly" }, 409);
        let out;
        try {
          out = await issue(env, db, { session: row.session, agentJwk: publicOnly(value.agentJwk), audience: row.audience, caps: JSON.parse(row.caps), ttl: row.ttl, approval: { id: row.id, at: Math.floor(now / 1000) }, subject: row.agent_id, now });
        } catch {
          // Nothing reached the caller, so the approval goes back to 'approved' and the agent may retry.
          await db.prepare("UPDATE approvals SET status = 'approved', claim_started = NULL WHERE id = ? AND status = 'claiming'").bind(row.id).run();
          return reply({ error: "issue_failed", reason: "the credential was not issued; retry the claim" }, 503);
        }
        await db.prepare("UPDATE approvals SET status = 'claimed', credential = ?, jti = ?, cred_exp = ? WHERE id = ?").bind(out.credential, out.jti, out.exp, row.id).run();
        return reply({ status: "issued", ...out }, 201);
      }

      // The agent itself asks for a credential, proving it holds its key. Policy comes from the owner's grant, not from the agent.
      if (m === "POST" && p === "/api/agent/credentials") {
        const { value } = { value: parseBody(raw).value };
        const th = request.headers.get("x-agent") || "", proof = request.headers.get("x-agent-proof") || "";
        const g = /^[A-Za-z0-9_-]{43}$/.test(th) ? await db.prepare("SELECT * FROM agent_grants WHERE thumb = ?").bind(th).first() : null;
        if (!g || g.expires < Math.floor(now / 1000)) return reply({ error: "no_grant", reason: "no active owner grant for this agent key" }, 403);
        const gj = JSON.parse(g.agent_jwk), aud = gj.aud;
        const okProof = await verifyAgentProof(proof, { agentJwk: publicOnly(gj), agentId: g.agent_id, method: m, url: request.url, body: raw, now, claimNonce: async (jti, exp) => { const r = await db.prepare("INSERT OR IGNORE INTO nonces (service, jti, exp) VALUES ('issuer', ?, ?)").bind(jti, exp).run(); return (r.meta?.changes ?? r.changes) === 1; } });
        if (!okProof) return reply({ error: "unauthorized", reason: "invalid agent proof" }, 401);
        const grantBinding = await bindAgent(db, g.agent_id, g.session, th, now);
        if (!grantBinding.ok) return reply({ error: "agent_id_taken", reason: grantBinding.reason }, 403);
        if (value.audience !== aud) { await appendAudit(db, "issuer", { decision: "agent_request_denied", agent: g.agent_id, reason: "audience outside the owner's grant" }, now, g.session); return reply({ status: "denied", reason: "audience is outside the owner's grant" }, 403); }
        const bad = validateCaps(value.capabilities);
        if (bad) return reply({ error: "bad_capabilities", reason: bad }, 400);
        const auto = JSON.parse(g.auto), askable = JSON.parse(g.askable);
        const has = (list, c, s) => list.some((x) => x.name === c.name && x.scopes.includes(s));
        let needsHuman = false;
        for (const c of value.capabilities) for (const s of c.scopes) {
          if (has(auto, c, s)) continue;
          if (has(askable, c, s)) { needsHuman = true; continue; }
          await appendAudit(db, "issuer", { decision: "agent_request_denied", agent: g.agent_id, aud, reason: `${c.name} on ${s} is outside the owner's grant`, caps: value.capabilities }, now, g.session);
          return reply({ status: "denied", reason: `${c.name} on ${s} is outside what the owner delegated to this agent` }, 403);
        }
        const ttl = Math.min(Math.max(Number(value.ttlSeconds) || 300, 5), MAX_TTL_SECONDS), agentJwk = publicOnly(gj);
        if (needsHuman) {
          const id = crypto.randomUUID();
          await db.prepare("INSERT INTO approvals (id, session, agent_id, agent_thumb, audience, caps, ttl, status, created) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)").bind(id, g.session, g.agent_id, th, aud, JSON.stringify(value.capabilities), ttl, new Date(now).toISOString()).run();
          await appendAudit(db, "issuer", { decision: "approval_requested", agent: g.agent_id, aud, caps: value.capabilities, approvalId: id }, now, g.session);
          return reply({ status: "pending_approval", approvalId: id }, 202);
        }
        return reply({ status: "issued", ...(await issue(env, db, { session: g.session, agentJwk, audience: aud, caps: value.capabilities, ttl, subject: g.agent_id, now })) }, 201);
      }
      if (p.startsWith("/api/hosted/")) {
        return hosted.route({ request, env, db, now, raw, p, m, reply, owner: () => owner(request, db, raw, now), handle });
      }

      if (m === "POST" && p === "/api/revocations") {
        const sid = await owner(request, db, raw, now);
        if (!sid) return reply({ error: "unauthorized", reason: "only the owner session can revoke" }, 401);
        const { value } = { value: parseBody(raw).value };
        let rows;
        if (value.jti) rows = (await db.prepare("SELECT jti, sub FROM credentials WHERE jti = ? AND session = ?").bind(String(value.jti), sid).all()).results;
        else if (value.agentId) rows = (await db.prepare("SELECT jti, sub FROM credentials WHERE sub = ? AND session = ?").bind(String(value.agentId), sid).all()).results;
        else return reply({ error: "bad_request" }, 400);
        for (const r of rows) {
          await db.prepare("INSERT OR IGNORE INTO revocations (jti, session, revoked_at) VALUES (?, ?, ?)").bind(r.jti, sid, new Date(now).toISOString()).run();
          await db.prepare("UPDATE approvals SET credential = NULL WHERE jti = ?").bind(r.jti).run();
          await appendAudit(db, "issuer", { decision: "revoke", agent: r.sub, jti: r.jti }, now, sid);
        }
        return reply({ revoked: rows.map((r) => r.jti) });
      }
      return reply({ error: "not_found" }, 404);
    } catch (e) {
      return reply({ error: "request_failed", reason: e.status ? e.message : "internal error" }, e.status || 500);
    }
  };
  return handle;
}
