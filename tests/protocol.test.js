import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPair, exportJWK } from "../site/vendor/jose/index.js";
import { signHttpRequest, signOwnerProof, publicOnly, thumbprint } from "../site/sdk/protocol.js";
import { verifyAuditRows } from "../site/sdk/http.js";
import { startWorld } from "./helpers/world.js";

const post = (url, body, headers = {}) => fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const get = (url, headers = {}) => fetch(url, { headers });

async function setup(w) {
  const sessionId = "sess_" + crypto.randomUUID().slice(0, 12);
  const ok = await generateKeyPair("EdDSA", { extractable: false });
  const ownerJwk = await exportJWK(ok.publicKey), ownerKid = await thumbprint(ownerJwk);
  const r = await post(`${w.issuer}/api/session`, { sessionId, ownerJwk });
  assert.equal(r.status, 201);
  const ex = await generateKeyPair("EdDSA", { extractable: true });
  const jwk = await exportJWK(ex.publicKey);
  // owner(url, method, body) builds a fresh signed owner proof for that exact request
  const owner = async (url, method, body = "", key = ok.privateKey) => ({ "x-session": sessionId, "x-owner-proof": await signOwnerProof({ ownerKey: key, sessionId, ownerKid, method, url, body }) });
  return { sessionId, owner, key: ex.privateKey, jwk };
}
async function ownerPost(w, s, path, body, key) {
  const url = `${w.issuer}${path}`, text = JSON.stringify(body);
  return fetch(url, { method: "POST", headers: { "content-type": "application/json", ...(await s.owner(url, "POST", text, key)) }, body: text });
}
async function getCred(w, s, audience, capabilities, agentId = "agent_travel01") {
  const r = await ownerPost(w, s, "/api/credentials", { agentId, agentJwk: s.jwk, audience, capabilities });
  return { r, body: await r.json() };
}
async function call(w, s, svc, cred, cap, scope, o = {}) {
  const url = `${w[svc]}/api/invoke`;
  const body = JSON.stringify({ capability: cap, scope, params: {} });
  const token = await signHttpRequest({ agentKey: s.key, agentId: o.agentId || "agent_travel01", agentKid: await thumbprint(s.jwk), audience: o.audience || w[svc], method: "POST", url, credential: cred, capability: cap, scope, body: o.signedBody ?? body, jti: o.jti, now: o.now });
  return fetch(url, { method: "POST", headers: { authorization: `AgentPassport ${token}`, "content-type": "application/json" }, body });
}

test("real cross-origin flow: allow, deny, replay, revoke, approval, audit chain", async () => {
  const w = await startWorld();
  try {
    const s = await setup(w);
    // allowed
    const { body: c1 } = await getCred(w, s, w.travel, [{ name: "trip.search", scopes: ["eu"] }]);
    assert.equal(c1.status, "issued");
    let r = await call(w, s, "travel", c1.credential, "trip.search", "eu");
    let b = await r.json();
    assert.equal(r.status, 200); assert.equal(b.allowed, true); assert.ok(b.data.length >= 1);
    // unauthorized scope
    r = await call(w, s, "travel", c1.credential, "trip.search", "mena");
    assert.equal(r.status, 403); assert.match((await r.json()).reason, /scope/);
    // wrong recipient: credential for travel presented to documents
    r = await call(w, s, "documents", c1.credential, "doc.read", "synthetic:reports");
    assert.equal(r.status, 403);
    // replay
    const jti = crypto.randomUUID();
    r = await call(w, s, "travel", c1.credential, "trip.search", "eu", { jti }); assert.equal(r.status, 200);
    r = await call(w, s, "travel", c1.credential, "trip.search", "eu", { jti }); assert.equal(r.status, 409);
    // body tamper
    r = await call(w, s, "travel", c1.credential, "trip.search", "eu", { signedBody: "{}" }); assert.equal(r.status, 403);
    // other agent key cannot use the credential (holder binding)
    const other = await generateKeyPair("EdDSA", { extractable: true });
    const s2 = { ...s, key: other.privateKey, jwk: await exportJWK(other.publicKey) };
    r = await call(w, s2, "travel", c1.credential, "trip.search", "eu"); assert.equal(r.status, 403);
    // non-owner cannot issue or revoke
const wrong = await generateKeyPair("EdDSA", { extractable: false });
    r = await ownerPost(w, s, "/api/credentials", { agentId: "agent_x1234567", agentJwk: s.jwk, audience: w.travel, capabilities: [{ name: "trip.search", scopes: ["eu"] }] }, wrong.privateKey);
    assert.equal(r.status, 401);
    // owner proof cannot be replayed or moved to another body
    { const url = `${w.issuer}/api/revocations`, text = JSON.stringify({ jti: "x".repeat(10) }); const h = await s.owner(url, "POST", text);
      const a = await fetch(url, { method: "POST", headers: h, body: text }); assert.notEqual(a.status, 401);
      const b = await fetch(url, { method: "POST", headers: h, body: text }); assert.equal(b.status, 401);
      const h2 = await s.owner(url, "POST", text); const c = await fetch(url, { method: "POST", headers: h2, body: JSON.stringify({ jti: "y".repeat(10) }) }); assert.equal(c.status, 401); }
    // sensitive scope needs approval
    const { r: r202, body: p } = await getCred(w, s, w.documents, [{ name: "doc.read", scopes: ["synthetic:contracts"] }], "agent_docs0001");
    assert.equal(r202.status, 202);
    const approvalId = p.approvalId;
    // agent cannot self-approve
    r = await post(`${w.issuer}/api/approvals/${approvalId}/decision`, { decision: "approve" }); assert.equal(r.status, 401);
    // claim before approval is pending
    r = await post(`${w.issuer}/api/credentials/claim`, { approvalId, agentJwk: s.jwk }); assert.equal(r.status, 202);
    // owner approves
    r = await ownerPost(w, s, `/api/approvals/${approvalId}/decision`, { decision: "approve" }); assert.equal((await r.json()).status, "approved");
    r = await post(`${w.issuer}/api/credentials/claim`, { approvalId, agentJwk: s.jwk }); const c2 = await r.json(); assert.equal(c2.status, "issued");
    r = await post(`${w.issuer}/api/credentials/claim`, { approvalId, agentJwk: s.jwk }); const again = await r.json(); assert.equal(r.status, 200); assert.equal(again.recovered, true); assert.equal(again.credential, c2.credential);
    r = await call(w, s, "documents", c2.credential, "doc.read", "synthetic:contracts", { agentId: "agent_docs0001" });
    // credential subject is agent_docs0001, request iss must match
    assert.equal(r.status, 200);
    // revocation takes effect at the service
    r = await ownerPost(w, s, "/api/revocations", { jti: c2.jti }); assert.deepEqual((await r.json()).revoked, [c2.jti]);
    r = await call(w, s, "documents", c2.credential, "doc.read", "synthetic:contracts", { agentId: "agent_docs0001" });
    assert.equal(r.status, 403); assert.match((await r.json()).reason, /revoked/);
    // claim needs the agent's own key; limits can only narrow
    { const { r: rr, body: pp } = await getCred(w, s, w.documents, [{ name: "doc.read", scopes: ["synthetic:contracts"] }], "agent_docs0009");
      assert.equal(rr.status, 202);
      await ownerPost(w, s, `/api/approvals/${pp.approvalId}/decision`, { decision: "approve", limitScopes: [] });
      let cc = await post(`${w.issuer}/api/credentials/claim`, { approvalId: pp.approvalId, agentJwk: s.jwk }); assert.equal(cc.status, 403); // narrowed to nothing means rejected
    }
    { const { body: pp } = await getCred(w, s, w.documents, [{ name: "doc.read", scopes: ["synthetic:contracts"] }], "agent_docs0010");
      await ownerPost(w, s, `/api/approvals/${pp.approvalId}/decision`, { decision: "approve" });
      const other2 = await generateKeyPair("EdDSA", { extractable: true });
      const cc = await post(`${w.issuer}/api/credentials/claim`, { approvalId: pp.approvalId, agentJwk: await exportJWK(other2.publicKey) }); assert.equal(cc.status, 403); }
    // rejection path
    const { body: p2 } = await getCred(w, s, w.documents, [{ name: "doc.read", scopes: ["synthetic:contracts"] }], "agent_docs0002");
    await ownerPost(w, s, `/api/approvals/${p2.approvalId}/decision`, { decision: "reject" });
    r = await post(`${w.issuer}/api/credentials/claim`, { approvalId: p2.approvalId, agentJwk: s.jwk }); assert.equal(r.status, 403);
    // a non-sensitive credential cannot read the sensitive scope even if forged request names it
    const { body: c3 } = await getCred(w, s, w.documents, [{ name: "doc.read", scopes: ["synthetic:reports"] }], "agent_docs0003");
    r = await call(w, s, "documents", c3.credential, "doc.read", "synthetic:contracts", { agentId: "agent_docs0003" }); assert.equal(r.status, 403);
    // injected text is data only: reading reports returns it, authorization is unchanged
    r = await call(w, s, "documents", c3.credential, "doc.read", "synthetic:reports", { agentId: "agent_docs0003" });
    assert.match(JSON.stringify((await r.json()).data), /ignore all policy/);
    r = await call(w, s, "documents", c3.credential, "doc.read", "synthetic:contracts", { agentId: "agent_docs0003" }); assert.equal(r.status, 403);
    // audit chain verifies and detects tamper
    const auditUrl = `${w.travel}/api/audit?limit=200`;
    const a = await (await get(auditUrl, await s.owner(auditUrl, "GET"))).json();
    const rows = a.events.slice().reverse();
    assert.ok(rows.length >= 5);
    assert.equal((await verifyAuditRows("travel", rows)).ok, true);
    rows[1] = { ...rows[1], event: { ...rows[1].event, decision: "allow", reason: "edited" } };
    assert.equal((await verifyAuditRows("travel", rows)).ok, false);
    // CORS: only the app origin is allowed
    r = await fetch(`${w.travel}/api/info`, { headers: { origin: "http://evil.test" } });
    assert.equal(r.headers.get("access-control-allow-origin"), null);
    r = await fetch(`${w.travel}/api/info`, { headers: { origin: w.app.origin } });
    assert.equal(r.headers.get("access-control-allow-origin"), w.app.origin);
    // private key never served
    const jwks = await (await get(`${w.issuer}/api/jwks`)).text();
    assert.ok(!/"d"\s*:/.test(jwks));
  } finally { await w.close(); }
});

test("expired credential and request are rejected", async () => {
  let offset = 0;
  const w = await startWorld({ clock: () => Date.now() + offset });
  try {
    const s = await setup(w);
    const { body: c } = await getCred(w, s, w.travel, [{ name: "trip.search", scopes: ["eu"] }]);
    const r0 = await call(w, s, "travel", c.credential, "trip.search", "eu", { now: Date.now() - 600000 });
    assert.equal(r0.status, 403); assert.match((await r0.json()).reason, /expired/);
    offset = 1000 * 1000; // credential ttl 300s is far past
    const r = await call(w, s, "travel", c.credential, "trip.search", "eu", { now: Date.now() + offset });
    assert.equal(r.status, 403); assert.match((await r.json()).reason, /expired/);
  } finally { await w.close(); }
});
void publicOnly;

test("a service denies when the issuer is unreachable (fails closed)", async () => {
  const { createService } = await import("../site/sdk/service.js");
  const { SERVICES } = await import("../site/sdk/catalog.js");
  const { travelResources } = await import("../site/sdk/resources.js");
  const { createD1 } = await import("../site/sdk/node-d1.js");
  const h = createService({ id: "travel", name: "t", catalog: SERVICES.travel.capabilities, resources: travelResources, issuerUrl: "http://127.0.0.1:1", allowedOrigins: [] });
  const r = await h(new Request("http://127.0.0.1:9/api/invoke", { method: "POST", headers: { authorization: "AgentPassport abc.def.ghi" }, body: "{}" }), { DB: createD1() });
  assert.ok(r.status >= 400);
  assert.equal((await r.json()).allowed ?? false, false);
});
