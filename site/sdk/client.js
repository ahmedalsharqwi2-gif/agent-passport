// AgentPassport browser/Node client. Agent and owner keys are non-extractable Ed25519 keys (WebCrypto via jose).
// Works with any key store that has async get(name) / put(name, value): IndexedDB in the browser, a Map in tests.
import { generateKeyPair, exportJWK } from "../vendor/jose/index.js";
import { signHttpRequest, signOwnerProof, signMemberProof, thumbprint } from "./protocol.js";

export class MemoryKeyStore {
  constructor() { this.m = new Map(); }
  async get(k) { return this.m.get(k); }
  async put(k, v) { this.m.set(k, v); }
  async delete(k) { this.m.delete(k); }
  async keys() { return [...this.m.keys()]; }
}

const rid = (p) => p + "_" + [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, "0")).join("");

export class AgentPassportClient {
  constructor({ issuer, services, store, fetchImpl }) {
    this.issuer = issuer.replace(/\/+$/, "");
    this.services = services; // { travel: origin, documents: origin }
    this.store = store;
    this.fetch = fetchImpl || ((...a) => fetch(...a));
    this.owner = null;
  }

  async init() {
    let o = await this.store.get("owner");
    if (!o) {
      const kp = await generateKeyPair("EdDSA", { extractable: false });
      const jwk = await exportJWK(kp.publicKey);
      o = { sessionId: rid("sess"), key: kp.privateKey, jwk, kid: await thumbprint(jwk), registered: false };
      await this.store.put("owner", o);
    }
    if (!o.registered) {
      const r = await this.#post("/api/session", { sessionId: o.sessionId, ownerJwk: o.jwk });
      if (r.status >= 400) throw new Error("could not register owner session: " + (r.body.reason || r.status));
      o.registered = true; await this.store.put("owner", o);
    }
    this.owner = o;
    return this;
  }

  async #post(path, body, headers = {}) {
    const r = await this.fetch(this.issuer + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  }
  async ownerRequest(method, path, body, base = this.issuer) {
    const url = base + path, text = method === "POST" ? JSON.stringify(body ?? {}) : "";
    const proof = await signOwnerProof({ ownerKey: this.owner.key, sessionId: this.owner.sessionId, ownerKid: this.owner.kid, method, url, body: text });
    const r = await this.fetch(url, { method, headers: { "content-type": "application/json", "x-session": this.owner.sessionId, "x-owner-proof": proof }, body: method === "POST" ? text : undefined });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  }

  async agent(id) {
    let a = await this.store.get("agent:" + id);
    if (!a) {
      const kp = await generateKeyPair("EdDSA", { extractable: false });
      const jwk = await exportJWK(kp.publicKey);
      a = { id, key: kp.privateKey, jwk, kid: await thumbprint(jwk) };
      await this.store.put("agent:" + id, a);
    }
    return a;
  }
  async rotateAgent(id) { await this.store.delete("agent:" + id); return this.agent(id); }

  // Ask the issuer for a credential. Sensitive scopes return pending_approval until the owner decides.
  async requestCredential(agentId, service, capabilities, ttlSeconds = 300) {
    const a = await this.agent(agentId);
    return this.ownerRequest("POST", "/api/credentials", { agentId: a.id, agentJwk: a.jwk, audience: this.services[service], capabilities, ttlSeconds });
  }
  async claim(agentId, approvalId) {
    const a = await this.agent(agentId);
    return this.#post("/api/credentials/claim", { approvalId, agentJwk: a.jwk });
  }
  // ---- Team roles ----
  // An operator is a team member with its own non-extractable key and a ceiling the owner sets. The
  // operator's key lives here in the browser too, so the demo can show the separation without a server.
  async member(id) {
    let m = await this.store.get("member:" + id);
    if (!m) {
      const kp = await generateKeyPair("EdDSA", { extractable: false });
      const jwk = await exportJWK(kp.publicKey);
      m = { id, key: kp.privateKey, jwk, kid: await thumbprint(jwk) };
      await this.store.put("member:" + id, m);
    }
    return m;
  }
  async addMember(memberId, ceiling, role = "operator") {
    const m = await this.member(memberId);
    return this.ownerRequest("POST", "/api/team", { memberId, memberJwk: m.jwk, role, ceiling });
  }
  team() { return this.ownerRequest("GET", "/api/team"); }
  async memberRequest(memberId, method, path, body) {
    const m = await this.member(memberId);
    const url = this.issuer + path, text = method === "POST" ? JSON.stringify(body ?? {}) : "";
    const proof = await signMemberProof({ memberKey: m.key, sessionId: this.owner.sessionId, memberId, memberKid: m.kid, method, url, body: text });
    const r = await this.fetch(url, { method, headers: { "content-type": "application/json", "x-session": this.owner.sessionId, "x-member": memberId, "x-member-proof": proof }, body: method === "POST" ? text : undefined });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  }
  async operatorCredential(memberId, agentId, service, capabilities, ttlSeconds = 300) {
    const a = await this.agent(agentId);
    return this.memberRequest(memberId, "POST", "/api/credentials", { agentId: a.id, agentJwk: a.jwk, audience: this.services[service], capabilities, ttlSeconds });
  }
  operatorDecide(memberId, approvalId, decision) { return this.memberRequest(memberId, "POST", `/api/approvals/${approvalId}/decision`, { decision }); }
  operatorTeam(memberId, body) { return this.memberRequest(memberId, "POST", "/api/team", body); }
  decide(approvalId, decision, limitScopes) { return this.ownerRequest("POST", `/api/approvals/${approvalId}/decision`, { decision, ...(limitScopes ? { limitScopes } : {}) }); }
  revoke(target) { return this.ownerRequest("POST", "/api/revocations", target); }
  approvals() { return this.ownerRequest("GET", "/api/approvals"); }
  credentials() { return this.ownerRequest("GET", "/api/credentials"); }
  // Hosted real-model agent (runs server-side; the owner key signs every call, the model key never leaves the server).
  hostedStatus() { return this.ownerRequest("GET", "/api/hosted/status"); }
  hostedStart() { return this.ownerRequest("POST", "/api/hosted/runs", {}); }
  hostedStep(runId, message) { return this.ownerRequest("POST", `/api/hosted/runs/${runId}/step`, { message }); }
  hostedRun(runId) { return this.ownerRequest("GET", `/api/hosted/runs/${runId}`); }
  async status(jti) { return (await this.fetch(`${this.issuer}/api/status?jti=${encodeURIComponent(jti)}`)).json(); }
  async info(service) { return (await this.fetch(`${this.services[service]}/api/info`)).json(); }
  async audit(service) {
    // The audit log names agents, grants and approvals: every origin needs the owner's signature.
    const base = service === "issuer" ? this.issuer : this.services[service];
    return (await this.ownerRequest("GET", "/api/audit?limit=200", undefined, base)).body;
  }
  // Public proof that a service's decision log is intact. Carries no identity.
  async chain(service) {
    const base = service === "issuer" ? this.issuer : this.services[service];
    return (await this.fetch(`${base}/api/chain`)).json();
  }

  // Signed call to a service. Options let the playground build deliberately bad requests.
  async invoke({ agentId, service, capability, scope, credential, params = {}, jti, now, signerKey, subject, audience, bodyOverride }) {
    const a = await this.agent(agentId);
    const origin = this.services[service];
    const url = `${origin}/api/invoke`;
    const body = JSON.stringify({ capability, scope, params });
    const token = await signHttpRequest({ agentKey: signerKey || a.key, agentId: subject || credentialSubject(credential), agentKid: a.kid, audience: audience || origin, method: "POST", url, credential, capability, scope, body: bodyOverride ?? body, jti, now });
    const r = await this.fetch(url, { method: "POST", headers: { authorization: `AgentPassport ${token}`, "content-type": "application/json" }, body });
    return { status: r.status, body: await r.json().catch(() => ({})), origin };
  }
}

export function credentialSubject(credential) {
  try { return JSON.parse(atob(credential.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).sub; } catch { return "unknown"; }
}
export function credentialClaims(credential) {
  try { return JSON.parse(atob(credential.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))); } catch { return null; }
}
