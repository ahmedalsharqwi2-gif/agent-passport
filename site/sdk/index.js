// AgentPassport SDK. Crypto is done only by the maintained `jose` library (Ed25519 / JWS / JWK)
// and WebCrypto SHA-256 for the audit chain. No hand-rolled primitives.
import { generateKeyPair, exportJWK, importJWK, SignJWT, jwtVerify, calculateJwkThumbprint, decodeProtectedHeader, decodeJwt } from "../vendor/jose/index.js";

const ALG = 'EdDSA';
const CRV = { crv: 'Ed25519' };
const b2h = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const uid = () => globalThis.crypto.randomUUID();

// Private keys are non-extractable by default. Pass { extractable: true } only in tests.
export async function generateAgentKeys({ extractable = false } = {}) {
  const { publicKey, privateKey } = await generateKeyPair(ALG, { ...CRV, extractable });
  const publicJwk = await exportJWK(publicKey);
  publicJwk.kid = await calculateJwkThumbprint(publicJwk);
  publicJwk.alg = ALG; publicJwk.use = 'sig';
  return { publicJwk, privateKey };
}

// ---- Registry (in memory; the host page may persist it) ----
export class Registry {
  constructor() { this.agents = new Map(); }
  register(manifest) {
    validateManifest(manifest);
    this.agents.set(manifest.id, manifest);
    return manifest.id;
  }
  get(id) { return this.agents.get(id); }
  discover(capability) {
    return [...this.agents.values()].filter((a) => a.capabilities.some((c) => c.name === capability));
  }
  jwks(id) { const a = this.get(id); return a ? { keys: [a.publicKey] } : { keys: [] }; }
}

export function validateManifest(m) {
  const fail = (why) => { throw new Error('invalid manifest: ' + why); };
  if (!m || typeof m !== 'object') fail('not an object');
  if (typeof m.id !== 'string' || !/^[a-z0-9][a-z0-9:._-]{2,63}$/.test(m.id)) fail('id');
  if (typeof m.name !== 'string' || m.name.length > 80) fail('name');
  if (!m.publicKey || m.publicKey.kty !== 'OKP' || m.publicKey.crv !== 'Ed25519' || m.publicKey.d !== undefined) fail('publicKey');
  if (!Array.isArray(m.capabilities) || m.capabilities.length > 50) fail('capabilities');
  for (const c of m.capabilities) {
    if (typeof c.name !== 'string' || !/^[a-z]+\.[a-z_]+$/.test(c.name)) fail('capability name');
    if (!Array.isArray(c.scopes) || c.scopes.some((s) => typeof s !== 'string' || s.length > 80)) fail('scopes');
  }
  return true;
}

// ---- Issue ----
export async function issueCredential({ issuerId, issuerKey, issuerKid, subject, audience, capabilities, ttlSeconds = 3600, now = Date.now() }) {
  if (!Array.isArray(capabilities) || capabilities.length === 0) throw new Error('no capabilities');
  const iat = Math.floor(now / 1000);
  return new SignJWT({ caps: capabilities })
    .setProtectedHeader({ alg: ALG, kid: issuerKid, typ: 'ap-credential+jwt' })
    .setIssuer(issuerId).setSubject(subject).setAudience(audience)
    .setIssuedAt(iat).setNotBefore(iat).setExpirationTime(iat + ttlSeconds).setJti(uid())
    .sign(issuerKey);
}

// Holder-signed request: binds the credential to a specific audience, capability, scope and nonce.
export async function signRequest({ agentId, agentKey, agentKid, audience, credential, capability, scope, now = Date.now() }) {
  const iat = Math.floor(now / 1000);
  return new SignJWT({ cred: credential, cap: capability, scope })
    .setProtectedHeader({ alg: ALG, kid: agentKid, typ: 'ap-request+jwt' })
    .setIssuer(agentId).setAudience(audience).setIssuedAt(iat).setExpirationTime(iat + 60).setJti(uid())
    .sign(agentKey);
}

// ---- Audit (hash-chained, tamper-evident locally; not tamper-proof) ----
export class AuditLog {
  constructor() { this.entries = []; }
  async append(event) {
    const prev = this.entries.length ? this.entries[this.entries.length - 1].hash : 'genesis';
    const body = { seq: this.entries.length, at: new Date().toISOString(), prev, event };
    const hash = b2h(await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(body))));
    this.entries.push({ ...body, hash });
    return hash;
  }
  async verifyChain() {
    let prev = 'genesis';
    for (const e of this.entries) {
      const { hash, ...body } = e;
      const h = b2h(await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(body))));
      if (e.prev !== prev || h !== hash) return false;
      prev = hash;
    }
    return true;
  }
}

// ---- Revocation ----
export class RevocationList {
  constructor() { this.ids = new Map(); }
  revoke(jti, reason = '') { this.ids.set(jti, { reason, at: new Date().toISOString() }); }
  isRevoked(jti) { return this.ids.has(jti); }
}

// ---- Policy engine: deny by default, deterministic, no LLM in the decision path ----
export class Authorizer {
  constructor({ registry, issuerRegistry = registry, revocations = new RevocationList(), audit = new AuditLog(), audienceId, requireConsent = false, replayWindowMs = 120000 }) {
    Object.assign(this, { registry, issuerRegistry, revocations, audit, audienceId, requireConsent, replayWindowMs });
    this.seenRequestIds = new Map();
    this.grants = new Map();   // credential jti -> { caps limited by human }
    this.pending = new Map();  // consent id -> request info
  }

  async #deny(reason, info = {}) {
    await this.audit.append({ decision: 'deny', reason, ...info });
    return { allowed: false, reason };
  }

  async #keyFor(agentId, kid) {
    const a = this.registry.get(agentId) || this.issuerRegistry.get(agentId);
    if (!a || !a.publicKey || a.publicKey.kid !== kid) return null;
    return importJWK(a.publicKey, ALG);
  }

  // Returns { allowed, reason, consentId? }
  async authorize(requestJws, { now = Date.now() } = {}) {
    let reqClaims;
    try {
      const header = decodeProtectedHeader(requestJws);
      if (header.alg !== ALG || header.typ !== 'ap-request+jwt') return this.#deny('bad request header');
      const unverified = decodeJwt(requestJws);
      const key = await this.#keyFor(unverified.iss, header.kid);
      if (!key) return this.#deny('unknown agent or key', { agent: String(unverified.iss) });
      ({ payload: reqClaims } = await jwtVerify(requestJws, key, { algorithms: [ALG], audience: this.audienceId, currentDate: new Date(now) }));
    } catch (e) {
      return this.#deny('request verification failed: ' + (e.code || 'invalid'));
    }
    // replay
    for (const [k, t] of this.seenRequestIds) if (now - t > this.replayWindowMs) this.seenRequestIds.delete(k);
    if (this.seenRequestIds.has(reqClaims.jti)) return this.#deny('replay', { agent: reqClaims.iss });
    this.seenRequestIds.set(reqClaims.jti, now);

    // credential
    let cred;
    try {
      const ch = decodeProtectedHeader(String(reqClaims.cred));
      if (ch.alg !== ALG || ch.typ !== 'ap-credential+jwt') return this.#deny('bad credential header', { agent: reqClaims.iss });
      const cu = decodeJwt(String(reqClaims.cred));
      const ikey = await this.#keyFor(cu.iss, ch.kid);
      if (!ikey) return this.#deny('unknown issuer or key', { agent: reqClaims.iss });
      ({ payload: cred } = await jwtVerify(reqClaims.cred, ikey, { algorithms: [ALG], audience: this.audienceId, currentDate: new Date(now) }));
    } catch (e) {
      return this.#deny('credential verification failed: ' + (e.code || 'invalid'), { agent: reqClaims.iss });
    }
    if (cred.sub !== reqClaims.iss) return this.#deny('credential subject mismatch', { agent: reqClaims.iss });
    if (this.revocations.isRevoked(cred.jti)) return this.#deny('credential revoked', { agent: reqClaims.iss, jti: cred.jti });

    // capability and scope: exact match against the (possibly human-limited) grant
    const caps = this.grants.get(cred.jti) || cred.caps;
    const cap = Array.isArray(caps) ? caps.find((c) => c.name === reqClaims.cap) : null;
    if (!cap) return this.#deny('capability not granted', { agent: reqClaims.iss, cap: String(reqClaims.cap) });
    if (!Array.isArray(cap.scopes) || !cap.scopes.includes(reqClaims.scope)) return this.#deny('scope not granted', { agent: reqClaims.iss, cap: reqClaims.cap, scope: String(reqClaims.scope) });

    const needConsent = typeof this.requireConsent === 'function' ? this.requireConsent(reqClaims.cap, reqClaims.scope) : this.requireConsent;
    if (needConsent && !this.#consented(cred.jti, reqClaims.cap, reqClaims.scope)) {
      const consentId = uid();
      this.pending.set(consentId, { jti: cred.jti, agent: reqClaims.iss, cap: reqClaims.cap, scope: reqClaims.scope });
      await this.audit.append({ decision: 'pending_consent', agent: reqClaims.iss, cap: reqClaims.cap, scope: reqClaims.scope, consentId });
      return { allowed: false, reason: 'human consent required', consentId };
    }
    await this.audit.append({ decision: 'allow', agent: reqClaims.iss, cap: reqClaims.cap, scope: reqClaims.scope, jti: cred.jti });
    return { allowed: true, reason: 'granted' };
  }

  #consented(jti, cap, scope) { return this.approved?.has(`${jti}|${cap}|${scope}`) ?? false; }

  // Human decisions. `limit` can only narrow, never widen.
  async approve(consentId, { limitScopes } = {}) {
    const p = this.pending.get(consentId);
    if (!p) throw new Error('unknown consent id');
    this.approved ??= new Set();
    if (limitScopes) {
      if (!limitScopes.includes(p.scope)) { /* human limited away the requested scope: treat as reject */ return this.reject(consentId, 'limited below request'); }
    }
    this.approved.add(`${p.jti}|${p.cap}|${p.scope}`);
    this.pending.delete(consentId);
    await this.audit.append({ decision: 'human_approve', consentId, ...p, limitScopes: limitScopes || null });
  }
  async reject(consentId, why = 'rejected by human') {
    const p = this.pending.get(consentId);
    if (!p) throw new Error('unknown consent id');
    this.pending.delete(consentId);
    await this.audit.append({ decision: 'human_reject', consentId, ...p, why });
  }
  async revoke(jti, reason) {
    this.revocations.revoke(jti, reason);
    await this.audit.append({ decision: 'revoke', jti, reason: reason || '' });
  }
}

// ---- Safe fetch of manifests/JWKS (SSRF guard) ----
export function assertSafeUrl(u) {
  const url = new URL(u);
  if (url.protocol !== 'https:') throw new Error('https only');
  if (url.username || url.password) throw new Error('credentials in url');
  const h = url.hostname.toLowerCase();
  const bad = /^(localhost|.*\.localhost|.*\.local|.*\.internal)$/.test(h)
    || /^\[/.test(h)                                  // IPv6 literals refused outright
    || /^\d+$/.test(h) || /^0x/i.test(h)               // integer / hex IPv4 forms
    || (/^\d{1,3}(\.\d{1,3}){3}$/.test(h) && isPrivateV4(h));
  if (bad) throw new Error('blocked host');
  if (!h.includes('.')) throw new Error('blocked host');
  return url;
}
function isPrivateV4(h) {
  const [a, b] = h.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224 || (a === 100 && b >= 64 && b <= 127);
}
export async function fetchManifest(u, { fetchImpl = fetch, maxBytes = 65536, timeoutMs = 5000 } = {}) {
  const url = assertSafeUrl(u);
  const res = await fetchImpl(url, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error('fetch failed');
  const text = await res.text();
  if (text.length > maxBytes) throw new Error('too large');
  const m = JSON.parse(text);
  validateManifest(m);
  return m;
}

// ---- Safe rendering helper: untrusted text is always escaped, never inserted as HTML ----
export function escapeHtml(s) {
  return String(s).replace(/[&<>"'`]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' }[c]));
}
