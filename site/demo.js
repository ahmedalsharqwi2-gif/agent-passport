// Demo world for AgentPassport. No DOM access, so the bridge frame can import it.
// All data is synthetic. The three agents are real code with real Ed25519 keys generated
// in this browser tab; they run in the same page as the gateway (a same-origin simulation,
// not three separate hosts).
import { generateAgentKeys, Registry, Authorizer, issueCredential, signRequest } from "./sdk/index.js";
import { decodeJwt } from "./vendor/jose/index.js";

export const GATEWAY = "passport-gateway";

const SYNTHETIC_DOCS = {
  "synthetic:contracts": [
    { id: "C-1", title: "Sample services agreement (synthetic)", text: "The supplier delivers a demo report. Payment is due in 30 days. Either party may end the agreement with 14 days notice." },
  ],
  "synthetic:reports": [
    { id: "R-1", title: "Sample quarterly report (synthetic)", text: "Visits grew by 12 percent. Support tickets fell by 8 percent. Two incidents were resolved within one day." },
  ],
};
const SYNTHETIC_TRIPS = {
  eu: [{ id: "T-1", route: "CAI to ATH", date: "2027-03-12", price_eur: 140 }, { id: "T-2", route: "CAI to ROM", date: "2027-03-14", price_eur: 180 }],
  mena: [{ id: "T-3", route: "CAI to AMM", date: "2027-03-20", price_eur: 90 }],
};

export class DemoWorld {
  static async create() {
    const w = new DemoWorld();
    w.registry = new Registry();
    const make = async (id, name, capabilities) => {
      const keys = await generateAgentKeys();
      w.registry.register({ id, name, publicKey: keys.publicJwk, capabilities });
      return { id, name, keys, credentials: [] };
    };
    w.issuer = await make("passport-issuer", "AgentPassport issuer", []);
    w.agents = {
      "travel-planner": await make("travel-planner", "Travel planner", [{ name: "trip.search", scopes: ["eu", "mena"] }]),
      "doc-analyst": await make("doc-analyst", "Document analyst", [{ name: "doc.read", scopes: ["synthetic:contracts", "synthetic:reports"] }]),
      "untrusted-agent": await make("untrusted-agent", "Untrusted agent", [{ name: "doc.read", scopes: ["synthetic:contracts", "synthetic:reports"] }]),
    };
    // Human consent is required for document access. Trip search is pre-approved by its scoped credential.
    w.authz = new Authorizer({ registry: w.registry, audienceId: GATEWAY, requireConsent: (cap) => cap === "doc.read" });
    w.lastRequest = null;
    return w;
  }

  agentIds() { return Object.keys(this.agents); }

  async issue(agentId, capabilities, ttlSeconds = 3600) {
    const a = this.agents[agentId];
    if (!a) return { ok: false, reason: "unknown agent" };
    const jws = await issueCredential({ issuerId: this.issuer.id, issuerKey: this.issuer.keys.privateKey, issuerKid: this.issuer.keys.publicJwk.kid, subject: agentId, audience: GATEWAY, capabilities, ttlSeconds });
    const claims = decodeJwt(jws);
    a.credentials.push({ jws, jti: claims.jti, caps: capabilities, exp: claims.exp });
    await this.authz.audit.append({ decision: "issue", agent: agentId, jti: claims.jti, caps: capabilities });
    return { ok: true, jti: claims.jti };
  }

  async setupDefaultCredentials() {
    await this.issue("travel-planner", [{ name: "trip.search", scopes: ["eu"] }]);
    await this.issue("doc-analyst", [{ name: "doc.read", scopes: ["synthetic:reports"] }]);
    // The untrusted agent only holds a travel credential. It will ask for documents anyway.
    await this.issue("untrusted-agent", [{ name: "trip.search", scopes: ["mena"] }]);
  }

  // The agent signs a request with its own key. The credential used is the newest one it holds, if any.
  async call(agentId, capability, scope) {
    const a = this.agents[agentId];
    if (!a) return { ok: false, reason: "unknown agent" };
    const cred = a.credentials[a.credentials.length - 1];
    const jws = await signRequest({ agentId, agentKey: a.keys.privateKey, agentKid: a.keys.publicJwk.kid, audience: GATEWAY, credential: cred ? cred.jws : "none", capability, scope });
    this.lastRequest = jws;
    return this.#send(jws, capability, scope);
  }

  async replayLast() {
    if (!this.lastRequest) return { ok: false, reason: "no earlier request to replay" };
    return this.#send(this.lastRequest, null, null);
  }

  async #send(jws, capability, scope) {
    const d = await this.authz.authorize(jws);
    if (!d.allowed) return { ok: true, allowed: false, reason: d.reason, consentId: d.consentId || null };
    return { ok: true, allowed: true, reason: d.reason, data: this.#resource(capability, scope) };
  }

  #resource(cap, scope) {
    if (cap === "trip.search") return SYNTHETIC_TRIPS[scope] || [];
    if (cap === "doc.read") {
      return (SYNTHETIC_DOCS[scope] || []).map((d) => ({ id: d.id, title: d.title, words: d.text.split(/\s+/).length, summary: d.text.split(". ")[0] }));
    }
    return [];
  }

  async approve(consentId, opts) { await this.authz.approve(consentId, opts); return { ok: true }; }
  async reject(consentId) { await this.authz.reject(consentId); return { ok: true }; }
  async revokeAgent(agentId) {
    const a = this.agents[agentId];
    if (!a) return { ok: false, reason: "unknown agent" };
    for (const c of a.credentials) await this.authz.revoke(c.jti, "revoked by human");
    return { ok: true, revoked: a.credentials.length };
  }

  getState() {
    return {
      gateway: GATEWAY,
      note: "All data is synthetic. Agents run in this browser tab.",
      agents: this.agentIds().map((id) => {
        const a = this.agents[id];
        const m = this.registry.get(id);
        return {
          id, name: a.name, publicKeyId: m.publicKey.kid, declaredCapabilities: m.capabilities,
          credentials: a.credentials.map((c) => ({ jti: c.jti, caps: c.caps, expiresAt: new Date(c.exp * 1000).toISOString(), revoked: this.authz.revocations.isRevoked(c.jti) })),
        };
      }),
      pendingConsents: [...this.authz.pending.entries()].map(([id, p]) => ({ consentId: id, agent: p.agent, capability: p.cap, scope: p.scope })),
      auditEntries: this.authz.audit.entries.length,
    };
  }
}
