// AgentPassport wire protocol. Runs unchanged in browsers, Cloudflare Workers and Node 22.
// Crypto is done by the vendored `jose` library (Ed25519 / JWS / JWK) and WebCrypto SHA-256.
import { SignJWT, jwtVerify, importJWK, decodeProtectedHeader, decodeJwt, calculateJwkThumbprint } from "../vendor/jose/index.js";

export const ALG = "EdDSA";
export const TYP_CREDENTIAL = "ap-credential+jwt";
export const TYP_REQUEST = "ap-request+jwt";
export const MAX_REQUEST_LIFETIME_S = 120;
export const CLOCK_TOLERANCE_S = 30;

export async function sha256b64url(text) {
  const d = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  let s = ""; for (const b of new Uint8Array(d)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export async function sha256hex(text) {
  const d = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
export const publicOnly = (jwk) => ({ kty: jwk.kty, crv: jwk.crv, x: jwk.x });
export const thumbprint = (jwk) => calculateJwkThumbprint(publicOnly(jwk));

// Issuer signs a credential bound to the agent's public key (RFC 7800 `cnf`).
export async function issueBoundCredential({ issuer, issuerKey, issuerKid, subject, agentJwk, audience, capabilities, ttlSeconds, approval, now = Date.now() }) {
  const iat = Math.floor(now / 1000);
  const claims = { caps: capabilities, cnf: { jwk: publicOnly(agentJwk) } };
  if (approval) claims.appr = approval; // { id, at } only when a human approved
  return new SignJWT(claims)
    .setProtectedHeader({ alg: ALG, kid: issuerKid, typ: TYP_CREDENTIAL })
    .setIssuer(issuer).setSubject(subject).setAudience(audience)
    .setIssuedAt(iat).setNotBefore(iat).setExpirationTime(iat + ttlSeconds).setJti(globalThis.crypto.randomUUID())
    .sign(issuerKey);
}

// Agent signs each HTTP request: bound to method, URL, body, audience and a one-time nonce (jti).
export async function signHttpRequest({ agentKey, agentId, agentKid, audience, method, url, credential, capability, scope, body = "", now = Date.now(), jti, lifetimeS = 60 }) {
  const iat = Math.floor(now / 1000);
  const u = new URL(url);
  return new SignJWT({ cred: credential, cap: capability, scope, htm: method.toUpperCase(), htu: u.origin + u.pathname, bh: await sha256b64url(body) })
    .setProtectedHeader({ alg: ALG, kid: agentKid, typ: TYP_REQUEST })
    .setIssuer(agentId).setAudience(audience).setIssuedAt(iat).setExpirationTime(iat + lifetimeS).setJti(jti || globalThis.crypto.randomUUID())
    .sign(agentKey);
}

const j = (token) => { try { return { header: decodeProtectedHeader(token), claims: decodeJwt(token) }; } catch { return null; } };

/**
 * Verify a signed request at the service. Returns { allowed, status, reason, steps, claims, credential }.
 * Every check appends to `steps` so a UI can show exactly what ran. Deny by default.
 * deps: { issuerUrl, getIssuerJwks(), isRevoked(jti) -> true|false|"unavailable", claimNonce(jti, expSec) -> bool, catalog, audience, method, url, body, now }
 */
export async function verifyHttpRequest(token, deps) {
  const steps = [];
  const fail = (step, reason, status = 403, extra = {}) => { steps.push({ step, ok: false, detail: reason }); return { allowed: false, status, reason, steps, ...extra }; };
  const ok = (step, detail = "") => steps.push({ step, ok: true, detail });
  const now = deps.now ?? Date.now();
  const date = new Date(now);

  if (typeof token !== "string" || token.length > 8000) return fail("parse request", "missing or oversized token", 401);
  const req = j(token);
  if (!req || req.header.alg !== ALG || req.header.typ !== TYP_REQUEST) return fail("parse request", "bad request header (need EdDSA, ap-request+jwt)", 401);
  const cred = j(String(req.claims.cred || ""));
  if (!cred || cred.header.alg !== ALG || cred.header.typ !== TYP_CREDENTIAL) return fail("parse credential", "missing or malformed credential", 401);
  ok("parse request and credential", "EdDSA, typed JWS");

  // 1. credential signature against the trusted issuer's published keys
  let credClaims;
  try {
    const jwks = await deps.getIssuerJwks();
    const jwk = jwks.keys.find((k) => k.kid === cred.header.kid);
    if (!jwk) return fail("credential issuer key", "credential key id is not in the trusted issuer's JWKS");
    ({ payload: credClaims } = await jwtVerify(req.claims.cred, await importJWK(jwk, ALG), { algorithms: [ALG], issuer: deps.issuerUrl, audience: deps.audience, currentDate: date, clockTolerance: CLOCK_TOLERANCE_S, typ: TYP_CREDENTIAL }));
  } catch (e) {
    const code = e.code || "ERR";
    if (String(code).startsWith("JWKS")) return fail("credential issuer key", `trusted issuer keys unavailable, failing closed (${code}${e.message ? ": " + e.message : ""})`, 503);
    const reason = { ERR_JWT_EXPIRED: "credential expired", ERR_JWT_CLAIM_VALIDATION_FAILED: `credential claim check failed (${e.claim || "claim"}: ${e.reason || "invalid"})`, ERR_JWS_SIGNATURE_VERIFICATION_FAILED: "credential signature invalid" }[code] || `credential rejected (${code})`;
    return fail("credential signature, issuer, audience, expiry", reason);
  }
  ok("credential signature, issuer, audience, expiry", `iss ${credClaims.iss}, aud ${credClaims.aud}, exp ${new Date(credClaims.exp * 1000).toISOString()}`);

  // 2. revocation (fail closed)
  const rev = await deps.isRevoked(credClaims.jti);
  if (rev === "unavailable") return fail("revocation status", "revocation status unavailable, failing closed", 503, { claims: credClaims });
  if (rev) return fail("revocation status", "credential revoked", 403, { claims: credClaims });
  ok("revocation status", "not revoked");

  // 3. proof of possession: request signed by the key bound in cnf
  let reqClaims;
  try {
    if (!credClaims.cnf?.jwk) return fail("holder binding", "credential has no bound key", 403, { claims: credClaims });
    ({ payload: reqClaims } = await jwtVerify(token, await importJWK(credClaims.cnf.jwk, ALG), { algorithms: [ALG], audience: deps.audience, currentDate: date, clockTolerance: CLOCK_TOLERANCE_S, typ: TYP_REQUEST }));
  } catch (e) {
    return fail("request signature, audience, expiry", e.code === "ERR_JWT_EXPIRED" ? "request expired" : `request signature or audience invalid (${e.code || "ERR"})`, 403, { claims: credClaims });
  }
  if (reqClaims.iss !== credClaims.sub) return fail("holder binding", "request issuer does not match credential subject", 403, { claims: credClaims });
  if (!reqClaims.exp || !reqClaims.iat || reqClaims.exp - reqClaims.iat > MAX_REQUEST_LIFETIME_S) return fail("request lifetime", "request lifetime too long", 403, { claims: credClaims });
  ok("holder binding and request signature", `signed by key bound to ${credClaims.sub}`);

  // 4. request binding to method, URL, body
  const u = new URL(deps.url);
  if (reqClaims.htm !== deps.method.toUpperCase() || reqClaims.htu !== u.origin + u.pathname) return fail("request binding", "request not bound to this method and URL", 403, { claims: credClaims });
  if (reqClaims.bh !== await sha256b64url(deps.body ?? "")) return fail("request binding", "body hash mismatch", 403, { claims: credClaims });
  ok("request binding", `${reqClaims.htm} ${reqClaims.htu}, body hash matches`);

  // 5. replay
  const fresh = await deps.claimNonce(reqClaims.jti, reqClaims.exp + CLOCK_TOLERANCE_S);
  if (!fresh) return fail("replay check", "replay: this request id was already used", 409, { claims: credClaims });
  ok("replay check", "request id unused");

  // 6. capability and scope: credential grant AND this service's own catalog
  const cap = String(reqClaims.cap), scope = String(reqClaims.scope);
  const granted = (credClaims.caps || []).find((c) => c.name === cap);
  if (!granted) return fail("capability", `capability ${cap} not granted by credential`, 403, { claims: credClaims });
  if (!granted.scopes.includes(scope)) return fail("scope", `scope ${scope} not granted for ${cap}`, 403, { claims: credClaims });
  const offered = deps.catalog[cap];
  if (!offered || !offered.scopes.includes(scope)) return fail("service catalog", `this service does not offer ${cap} on ${scope}`, 403, { claims: credClaims });
  ok("capability and scope", `${cap} on ${scope}`);

  // 7. human approval for sensitive scopes, enforced here
  if (offered.sensitive?.includes(scope)) {
    if (!credClaims.appr?.id) return fail("human approval", `${scope} needs a credential issued after human approval`, 403, { claims: credClaims });
    ok("human approval", `approval ${credClaims.appr.id}`);
  }
  return { allowed: true, status: 200, reason: "granted", steps, claims: credClaims, request: reqClaims, capability: cap, scope };
}

export const TYP_OWNER = "ap-owner+jwt";
// The human owner proves control of a session by signing each owner request with a non-extractable key held in the browser.
export async function signOwnerProof({ ownerKey, sessionId, ownerKid, method, url, body = "", now = Date.now() }) {
  const iat = Math.floor(now / 1000), u = new URL(url);
  return new SignJWT({ htm: method.toUpperCase(), htu: u.origin + u.pathname, bh: await sha256b64url(body) })
    .setProtectedHeader({ alg: ALG, kid: ownerKid, typ: TYP_OWNER }).setIssuer(sessionId).setIssuedAt(iat).setExpirationTime(iat + 60).setJti(globalThis.crypto.randomUUID()).sign(ownerKey);
}
export async function verifyOwnerProof(token, { ownerJwk, sessionId, method, url, body = "", now = Date.now(), claimNonce }) {
  try {
    const { payload } = await jwtVerify(token, await importJWK(ownerJwk, ALG), { algorithms: [ALG], issuer: sessionId, currentDate: new Date(now), clockTolerance: CLOCK_TOLERANCE_S, typ: TYP_OWNER });
    const u = new URL(url);
    if (payload.exp - payload.iat > 120 || payload.htm !== method.toUpperCase() || payload.htu !== u.origin + u.pathname || payload.bh !== await sha256b64url(body)) return false;
    return await claimNonce(payload.jti, payload.exp + CLOCK_TOLERANCE_S);
  } catch { return false; }
}

export const TYP_MEMBER = "ap-member+jwt";
// A team operator proves control of their own key on each request. The claim names the member id, so a
// proof signed for one member cannot be replayed as another, and the issuer only accepts it for a member
// row of the same owner session.
export async function signMemberProof({ memberKey, sessionId, memberId, memberKid, method, url, body = "", now = Date.now() }) {
  const iat = Math.floor(now / 1000), u = new URL(url);
  return new SignJWT({ htm: method.toUpperCase(), htu: u.origin + u.pathname, bh: await sha256b64url(body), mid: memberId })
    .setProtectedHeader({ alg: ALG, kid: memberKid, typ: TYP_MEMBER }).setIssuer(sessionId).setIssuedAt(iat).setExpirationTime(iat + 60).setJti(globalThis.crypto.randomUUID()).sign(memberKey);
}
export async function verifyMemberProof(token, { memberJwk, sessionId, memberId, method, url, body = "", now = Date.now(), claimNonce }) {
  try {
    const { payload } = await jwtVerify(token, await importJWK(memberJwk, ALG), { algorithms: [ALG], issuer: sessionId, currentDate: new Date(now), clockTolerance: CLOCK_TOLERANCE_S, typ: TYP_MEMBER });
    const u = new URL(url);
    if (payload.mid !== memberId) return false;
    if (payload.exp - payload.iat > 120 || payload.htm !== method.toUpperCase() || payload.htu !== u.origin + u.pathname || payload.bh !== await sha256b64url(body)) return false;
    return await claimNonce(payload.jti, payload.exp + CLOCK_TOLERANCE_S);
  } catch { return false; }
}

export const TYP_AGENT = "ap-agent+jwt";
// An agent proves it holds its key when it asks the issuer for a credential (used by the hosted agent).
export async function signAgentProof({ agentKey, agentId, agentKid, method, url, body = "", now = Date.now() }) {
  const iat = Math.floor(now / 1000), u = new URL(url);
  return new SignJWT({ htm: method.toUpperCase(), htu: u.origin + u.pathname, bh: await sha256b64url(body) })
    .setProtectedHeader({ alg: ALG, kid: agentKid, typ: TYP_AGENT }).setIssuer(agentId).setIssuedAt(iat).setExpirationTime(iat + 60).setJti(globalThis.crypto.randomUUID()).sign(agentKey);
}
export async function verifyAgentProof(token, { agentJwk, agentId, method, url, body = "", now = Date.now(), claimNonce }) {
  try {
    const { payload } = await jwtVerify(token, await importJWK(agentJwk, ALG), { algorithms: [ALG], issuer: agentId, currentDate: new Date(now), clockTolerance: CLOCK_TOLERANCE_S, typ: TYP_AGENT });
    const u = new URL(url);
    if (payload.exp - payload.iat > 120 || payload.htm !== method.toUpperCase() || payload.htu !== u.origin + u.pathname || payload.bh !== await sha256b64url(body)) return false;
    return await claimNonce(payload.jti, payload.exp + CLOCK_TOLERANCE_S);
  } catch { return false; }
}
