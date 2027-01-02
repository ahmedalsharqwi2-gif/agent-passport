// AgentPassport issuer API: sessions, credential issuance, human approvals, revocation, status, audit.
// The signing key is a Cloudflare secret (ISSUER_PRIVATE_JWK). Only the public JWK is ever served.
import { importJWK } from "../vendor/jose/index.js";
import { issueBoundCredential, publicOnly, thumbprint, verifyOwnerProof, verifyMemberProof, verifyAgentProof, ALG } from "./protocol.js";
import { createHosted } from "./hosted.js";
import { createModelProxy, modelsReply } from "./modelproxy.js";
import { ALL_CAPABILITIES, MAX_TTL_SECONDS } from "./catalog.js";
import { json, corsHeaders, RateLimiter, clientKey, parseBody, appendAudit, readAudit, bindAgent, verifyAuditChains } from "./http.js";
import { ROLES, MEMBER_ROLES, ensureTeamSchema, getMember, listMembers, putMember, withinCeiling, capsSummary } from "./team.js";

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

  // Who is calling: the business owner (the session key) or a team operator (their own key, with the
  // ceiling the owner set). A member proof is accepted only for a member row of this session and only
  // for the operator role, so a member key can never act as the owner.
  async function actor(request, db, raw, now) {
    const sid = request.headers.get("x-session") || "";
    if (!ID.test(sid)) return null;
    const row = await db.prepare("SELECT owner_jwk FROM sessions WHERE id = ?").bind(sid).first();
    if (!row) return null;
    const claimNonce = async (jti, exp) => {
      await db.prepare("DELETE FROM nonces WHERE exp < ?").bind(Math.floor(now / 1000)).run();
      const r = await db.prepare("INSERT OR IGNORE INTO nonces (service, jti, exp) VALUES ('issuer', ?, ?)").bind(jti, exp).run();
      return (r.meta?.changes ?? r.changes) === 1;
    };
    const proof = request.headers.get("x-owner-proof") || "";
    if (proof.length >= 20 && proof.length <= 2000) {
      const ok = await verifyOwnerProof(proof, { ownerJwk: JSON.parse(row.owner_jwk), sessionId: sid, method: request.method, url: request.url, body: raw, now, claimNonce });
      return ok ? { session: sid, role: ROLES.OWNER, memberId: null, ceiling: null } : null;
    }
    const mid = request.headers.get("x-member") || "", mproof = request.headers.get("x-member-proof") || "";
    if (!ID.test(mid) || mproof.length < 20 || mproof.length > 2000) return null;
    const m = await getMember(db, sid, mid);
    if (!m || m.role !== ROLES.OPERATOR) return null;
    const ok = await verifyMemberProof(mproof, { memberJwk: JSON.parse(m.jwk), sessionId: sid, memberId: mid, method: request.method, url: request.url, body: raw, now, claimNonce });
    return ok ? { session: sid, role: ROLES.OPERATOR, memberId: mid, ceiling: JSON.parse(m.ceiling) } : null;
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
  // Team roles. Only the owner session key may change the team, and an operator's configuration is
  // always checked against the ceiling the owner set for them.
  const ownerOnly = (a) => a?.role === ROLES.OWNER;
  const ceilingCheck = (a, caps) => (a.role === ROLES.OPERATOR ? withinCeiling(caps, a.ceiling) : { ok: true });
  const validAgentJwk = (j) => j && j.kty === "OKP" && j.crv === "Ed25519" && typeof j.x === "string" && j.x.length === 43 && j.d === undefined;

  async function issue(env, db, { session, agentJwk, audience, caps, ttl, approval, subject, now, requestedBy = "owner" }) {
    const s = await signer(env);
    const cred = await issueBoundCredential({ issuer: issuerUrl, issuerKey: s.key, issuerKid: s.kid, subject, agentJwk, audience, capabilities: caps, ttlSeconds: ttl, approval, now });
    const claims = JSON.parse(atob(cred.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    await db.prepare("INSERT INTO credentials (jti, session, sub, aud, caps, exp, created, requested_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(claims.jti, session, subject, audience, JSON.stringify(caps), claims.exp, new Date(now).toISOString(), requestedBy).run();
    await appendAudit(db, "issuer", { decision: "issue", agent: subject, aud: audience, jti: claims.jti, caps, approved: !!approval, by: requestedBy }, now, session);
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
    await ensureTeamSchema(db);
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
        const a = await actor(request, db, raw, now);
        if (!a) return reply({ error: "unauthorized", reason: "owner proof required to read the audit log" }, 401);
        if (!ownerOnly(a)) return reply({ error: "owner_only", reason: "the audit log is the business owner's: an operator reads its own decisions in the response it gets, not the whole log" }, 403);
        const sid = a.session;
        return reply({ service: "issuer", events: await readAudit(db, "issuer", Number(url.searchParams.get("limit")) || 50, sid) });
      }
      // Public proof that the decision log is intact: length, first and last hash, and the result of re-checking
      // it. It carries no agent, capability, scope or decision detail.
      if (m === "GET" && p === "/api/chain") {
        if (chainCache.body && now - chainCache.at < 30000) return reply(chainCache.body);
        const { results } = await db.prepare("SELECT seq, ts, event, prev, hash, session FROM audit WHERE service = 'issuer' ORDER BY seq ASC LIMIT 5000").all();
        const rows = results.map((r) => ({ ...r, event: JSON.parse(r.event) }));
        const totalRow = await db.prepare("SELECT COUNT(*) AS n FROM audit WHERE service = 'issuer'").first();
        const total = Number(totalRow?.n ?? rows.length);
        const firstSeq = rows.length ? rows[0].seq : null, lastSeq = rows.length ? rows[rows.length - 1].seq : null;
        const coverage = rows.length >= total ? "full" : "partial";
        const check = await verifyAuditChains("issuer", rows);
        const body = { service: "issuer", length: rows.length, total, firstSeq, lastSeq, coverage, chains: check.chains, valid: check.ok, unowned: check.unowned, note: "Public proof only. Which agent asked for what is in the owner-only log.", checked: new Date(now).toISOString() };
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

      // Team: who may configure this owner's agents. Only the owner adds a member or changes a ceiling;
      // a member never changes the team, so nobody can hand themselves more than the owner gave them.
      if (m === "POST" && p === "/api/team") {
        const a = await actor(request, db, raw, now);
        if (!a) return reply({ error: "unauthorized", reason: "missing or invalid owner proof" }, 401);
        if (!ownerOnly(a)) {
          await appendAudit(db, "issuer", { decision: "team_change_denied", by: a.memberId, reason: "only the business owner can change the team" }, now, a.session);
          return reply({ error: "owner_only", reason: "only the business owner can add a member or change a member's ceiling" }, 403);
        }
        const { value } = { value: parseBody(raw).value };
        if (!ID.test(value.memberId || "")) return reply({ error: "bad_request", reason: "memberId" }, 400);
        if (!validAgentJwk(value.memberJwk)) return reply({ error: "bad_request", reason: "memberJwk must be a public Ed25519 JWK" }, 400);
        const role = value.role || ROLES.OPERATOR;
        if (!MEMBER_ROLES.includes(role)) return reply({ error: "bad_request", reason: `role must be one of ${MEMBER_ROLES.join(", ")}` }, 400);
        const badCeiling = validateCaps(value.ceiling);
        if (badCeiling) return reply({ error: "bad_ceiling", reason: badCeiling }, 400);
        const out = await putMember(db, a.session, { id: value.memberId, role, jwk: publicOnly(value.memberJwk), ceiling: value.ceiling }, now);
        if (!out.ok) return reply({ error: out.reason, reason: "a member's key is fixed once added; pick a new member id to change the key" }, 409);
        await appendAudit(db, "issuer", { decision: out.created ? "member_added" : "member_ceiling", member: value.memberId, role, ceiling: value.ceiling, by: "owner" }, now, a.session);
        return reply({ member: { ...out.member, ceiling: capsSummary(out.member.ceiling) }, created: out.created }, out.created ? 201 : 200);
      }
      if (m === "GET" && p === "/api/team") {
        const a = await actor(request, db, raw, now);
        if (!a) return reply({ error: "unauthorized" }, 401);
        if (ownerOnly(a)) {
          const members = await listMembers(db, a.session);
          return reply({ role: ROLES.OWNER, members: members.map((x) => ({ ...x, ceilingText: capsSummary(x.ceiling) })) });
        }
        const me = await getMember(db, a.session, a.memberId);
        return reply({ role: ROLES.OPERATOR, members: [{ id: me.id, role: me.role, ceiling: JSON.parse(me.ceiling), ceilingText: capsSummary(JSON.parse(me.ceiling)), created: me.created }] });
      }

      if (m === "POST" && p === "/api/credentials") {
        const { value } = { value: parseBody(raw).value };
        const a = await actor(request, db, raw, now);
        if (!a) return reply({ error: "unauthorized", reason: "missing or invalid owner proof" }, 401);
        const sid = a.session, requestedBy = a.memberId || "owner";
        if (!validAgentJwk(value.agentJwk)) return reply({ error: "bad_request", reason: "agentJwk must be a public Ed25519 JWK" }, 400);
        if (!ID.test(value.agentId || "")) return reply({ error: "bad_request", reason: "agentId" }, 400);
        if (!allowedAudiences().includes(value.audience)) return reply({ error: "bad_audience", reason: "audience is not a registered service" }, 400);
        const bad = validateCaps(value.capabilities);
        if (bad) return reply({ error: "bad_capabilities", reason: bad }, 400);
        // An operator configures agents only inside the ceiling the owner set. Asking for one scope
        // more is refused here, before an approval exists that someone might be tempted to wave through.
        const inside = ceilingCheck(a, value.capabilities);
        if (!inside.ok) {
          await appendAudit(db, "issuer", { decision: "operator_denied", agent: value.agentId, by: requestedBy, reason: `${inside.capability} on ${inside.scope} is outside this operator's ceiling`, caps: value.capabilities }, now, sid);
          return reply({ error: "outside_ceiling", reason: `${inside.capability} on ${inside.scope} is outside the ceiling the owner gave this operator`, ceiling: capsSummary(a.ceiling) }, 403);
        }
        const ttl = Math.min(Math.max(Number(value.ttlSeconds) || 300, 5), MAX_TTL_SECONDS);
        const agentJwk = publicOnly(value.agentJwk);
        // An agent id belongs to one key and one owner session. Another session cannot issue under it.
        const agentThumb = await thumbprint(agentJwk);
        const binding = await bindAgent(db, value.agentId, sid, agentThumb, now);
        if (!binding.ok) return reply({ error: "agent_id_taken", reason: binding.reason }, 409);
        if (sensitive(value.capabilities)) {
          const id = crypto.randomUUID();
          await db.prepare("INSERT INTO approvals (id, session, agent_id, agent_thumb, audience, caps, ttl, status, created, requested_by) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)").bind(id, sid, value.agentId, agentThumb, value.audience, JSON.stringify(value.capabilities), ttl, new Date(now).toISOString(), requestedBy).run();
          await appendAudit(db, "issuer", { decision: "approval_requested", agent: value.agentId, aud: value.audience, caps: value.capabilities, approvalId: id, by: requestedBy }, now, sid);
          return reply({ status: "pending_approval", approvalId: id, requestedBy }, 202);
        }
        return reply({ status: "issued", ...(await issue(env, db, { session: sid, agentJwk, audience: value.audience, caps: value.capabilities, ttl, subject: value.agentId, now, requestedBy })) }, 201);
      }

      if (m === "GET" && p === "/api/credentials") {
        const a = await actor(request, db, raw, now);
        if (!a) return reply({ error: "unauthorized" }, 401);
        const sql = ownerOnly(a)
          ? "SELECT c.jti, c.sub, c.aud, c.caps, c.exp, c.requested_by, (r.jti IS NOT NULL) AS revoked FROM credentials c LEFT JOIN revocations r ON r.jti = c.jti WHERE c.session = ? ORDER BY c.created DESC LIMIT 100"
          : "SELECT c.jti, c.sub, c.aud, c.caps, c.exp, c.requested_by, (r.jti IS NOT NULL) AS revoked FROM credentials c LEFT JOIN revocations r ON r.jti = c.jti WHERE c.session = ? AND c.requested_by = ? ORDER BY c.created DESC LIMIT 100";
        const { results } = ownerOnly(a) ? await db.prepare(sql).bind(a.session).all() : await db.prepare(sql).bind(a.session, a.memberId).all();
        return reply({ credentials: results.map((r) => ({ ...r, caps: JSON.parse(r.caps), revoked: !!r.revoked })) });
      }

      if (m === "GET" && p === "/api/approvals") {
        const a = await actor(request, db, raw, now);
        if (!a) return reply({ error: "unauthorized" }, 401);
        const { results } = ownerOnly(a)
          ? await db.prepare("SELECT id, agent_id, audience, caps, status, created, requested_by FROM approvals WHERE session = ? ORDER BY created DESC LIMIT 50").bind(a.session).all()
          : await db.prepare("SELECT id, agent_id, audience, caps, status, created, requested_by FROM approvals WHERE session = ? AND requested_by = ? ORDER BY created DESC LIMIT 50").bind(a.session, a.memberId).all();
        return reply({ approvals: results.map((r) => ({ ...r, caps: JSON.parse(r.caps) })) });
      }
      let mm;
      if (m === "GET" && (mm = p.match(/^\/api\/approvals\/([0-9a-f-]{36})$/))) {
        // The status of a request belongs to the owner session that made it, and an operator sees
        // only the requests it raised itself.
        const a = await actor(request, db, raw, now);
        if (!a) return reply({ error: "unauthorized", reason: "owner proof required to read an approval" }, 401);
        const r = ownerOnly(a)
          ? await db.prepare("SELECT status FROM approvals WHERE id = ? AND session = ?").bind(mm[1], a.session).first()
          : await db.prepare("SELECT status FROM approvals WHERE id = ? AND session = ? AND requested_by = ?").bind(mm[1], a.session, a.memberId).first();
        return r ? reply({ id: mm[1], status: r.status }) : reply({ error: "not_found" }, 404);
      }
      if (m === "POST" && (mm = p.match(/^\/api\/approvals\/([0-9a-f-]{36})\/decision$/))) {
        // A sensitive decision is the business owner's alone. The person who configured the agent can
        // raise the request, but the signature that approves it has to be the owner's.
        const a = await actor(request, db, raw, now);
        if (!a) return reply({ error: "unauthorized", reason: "only the owner session can decide" }, 401);
        if (!ownerOnly(a)) {
          await appendAudit(db, "issuer", { decision: "approval_denied_role", approvalId: mm[1], by: a.memberId, reason: "only the business owner approves a sensitive request" }, now, a.session);
          return reply({ error: "owner_only", reason: "only the business owner can approve or reject a sensitive request" }, 403);
        }
        const sid = a.session;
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
          await db.prepare("INSERT INTO approvals (id, session, agent_id, agent_thumb, audience, caps, ttl, status, created, requested_by) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)").bind(id, g.session, g.agent_id, th, aud, JSON.stringify(value.capabilities), ttl, new Date(now).toISOString(), "agent:" + g.agent_id).run();
          await appendAudit(db, "issuer", { decision: "approval_requested", agent: g.agent_id, aud, caps: value.capabilities, approvalId: id }, now, g.session);
          return reply({ status: "pending_approval", approvalId: id }, 202);
        }
        return reply({ status: "issued", ...(await issue(env, db, { session: g.session, agentJwk, audience: aud, caps: value.capabilities, ttl, subject: g.agent_id, now })) }, 201);
      }
      if (p.startsWith("/api/hosted/")) {
        const a = await actor(request, db, raw, now);
        return hosted.route({ request, env, db, now, raw, p, m, reply, actor: a, handle });
      }

      if (m === "POST" && p === "/api/revocations") {
        const a = await actor(request, db, raw, now);
        if (!a) return reply({ error: "unauthorized", reason: "only the owner session can revoke" }, 401);
        const sid = a.session, mine = ownerOnly(a) ? "" : " AND requested_by = ?", extra = ownerOnly(a) ? [] : [a.memberId];
        const { value } = { value: parseBody(raw).value };
        let rows;
        if (value.jti) rows = (await db.prepare(`SELECT jti, sub FROM credentials WHERE jti = ? AND session = ?${mine}`).bind(String(value.jti), sid, ...extra).all()).results;
        else if (value.agentId) rows = (await db.prepare(`SELECT jti, sub FROM credentials WHERE sub = ? AND session = ?${mine}`).bind(String(value.agentId), sid, ...extra).all()).results;
        else return reply({ error: "bad_request" }, 400);
        // An operator can revoke what it configured, not what the owner issued itself.
        if (!rows.length && !ownerOnly(a)) return reply({ error: "not_found", reason: "no credential you configured matches; the owner's own credentials are not yours to revoke" }, 404);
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
