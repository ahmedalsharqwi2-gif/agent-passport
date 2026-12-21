// Regression tests for the four holes found in the permission audit of 2026-12-21:
// the issuer audit log, an approval's status, agent identity binding, and hosted agent keys at rest.
import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPair, exportJWK } from "../site/vendor/jose/index.js";
import { signOwnerProof, signHttpRequest, thumbprint } from "../site/sdk/protocol.js";
import { isSealedJwk } from "../site/sdk/hosted.js";
import { startWorld } from "./helpers/world.js";

const post = (url, body, headers = {}) => fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const get = (url, headers = {}) => fetch(url, { headers });

async function session(w) {
  const sessionId = "sess_" + crypto.randomUUID().slice(0, 12);
  const ok = await generateKeyPair("EdDSA", { extractable: false });
  const ownerJwk = await exportJWK(ok.publicKey), ownerKid = await thumbprint(ownerJwk);
  assert.equal((await post(`${w.issuer}/api/session`, { sessionId, ownerJwk })).status, 201);
  const agent = await generateKeyPair("EdDSA", { extractable: true });
  const agentJwk = await exportJWK(agent.publicKey);
  const headers = async (url, method, body = "") => ({ "x-session": sessionId, "x-owner-proof": await signOwnerProof({ ownerKey: ok.privateKey, sessionId, ownerKid, method, url, body }) });
  const kid = await thumbprint(agentJwk);
  // One signed call to a service with a credential this session holds.
  const invoke = async (w, svc, credential, { agentId, capability = "trip.search", scope = "eu" } = {}) => {
    const url = `${w[svc]}/api/invoke`, body = JSON.stringify({ capability, scope, params: {} });
    const token = await signHttpRequest({ agentKey: agent.privateKey, agentId, agentKid: kid, audience: w[svc], method: "POST", url, credential, capability, scope, body });
    return fetch(url, { method: "POST", headers: { authorization: `AgentPassport ${token}`, "content-type": "application/json" }, body });
  };
  return { sessionId, agentJwk, headers, invoke };
}

test("the issuer audit log needs an owner proof", async () => {
  const w = await startWorld();
  try {
    const s = await session(w);
    // Something worth reading first.
    assert.equal((await post(`${w.issuer}/api/credentials`, { agentId: "agent_audit01", agentJwk: s.agentJwk, audience: w.travel, capabilities: [{ name: "trip.search", scopes: ["eu"] }] }, await s.headers(`${w.issuer}/api/credentials`, "POST", JSON.stringify({ agentId: "agent_audit01", agentJwk: s.agentJwk, audience: w.travel, capabilities: [{ name: "trip.search", scopes: ["eu"] }] })))).status, 201);
    // Anonymous read: refused, and no events leak in the body.
    const anon = await get(`${w.issuer}/api/audit?limit=50`);
    assert.equal(anon.status, 401);
    const anonBody = await anon.json();
    assert.equal(anonBody.events, undefined);
    assert.equal(anonBody.error, "unauthorized");
    // A forged proof is not a proof.
    const forged = await get(`${w.issuer}/api/audit?limit=50`, { "x-session": s.sessionId, "x-owner-proof": "x".repeat(64) });
    assert.equal(forged.status, 401);
    // The owner reads it, and the grant is there.
    const url = `${w.issuer}/api/audit?limit=50`;
    const mine = await get(url, await s.headers(url, "GET"));
    assert.equal(mine.status, 200);
    const events = (await mine.json()).events;
    assert.ok(events.some((e) => e.event.decision === "issue"));
  } finally { await w.close(); }
});

test("an approval's status is visible only to the session that made it", async () => {
  const w = await startWorld();
  try {
    const a = await session(w), b = await session(w);
    const body = { agentId: "agent_approval01", agentJwk: a.agentJwk, audience: w.documents, capabilities: [{ name: "doc.read", scopes: ["synthetic:contracts"] }] };
    const r = await post(`${w.issuer}/api/credentials`, body, await a.headers(`${w.issuer}/api/credentials`, "POST", JSON.stringify(body)));
    assert.equal(r.status, 202);
    const { approvalId } = await r.json();
    assert.ok(approvalId);
    const path = `/api/approvals/${approvalId}`;
    assert.equal((await get(`${w.issuer}${path}`)).status, 401);
    // Another owner session learns nothing: not the status, not even that the id exists.
    const other = await get(`${w.issuer}${path}`, await b.headers(`${w.issuer}${path}`, "GET"));
    assert.equal(other.status, 404);
    const owner = await get(`${w.issuer}${path}`, await a.headers(`${w.issuer}${path}`, "GET"));
    assert.equal(owner.status, 200);
    assert.equal((await owner.json()).status, "pending");
  } finally { await w.close(); }
});

test("an agent id is bound to one key and one owner session", async () => {
  const w = await startWorld();
  try {
    const a = await session(w), b = await session(w);
    const caps = [{ name: "trip.search", scopes: ["eu"] }];
    const issue = async (s, agentId, agentJwk) => {
      const body = { agentId, agentJwk, audience: w.travel, capabilities: caps };
      return post(`${w.issuer}/api/credentials`, body, await s.headers(`${w.issuer}/api/credentials`, "POST", JSON.stringify(body)));
    };
    assert.equal((await issue(a, "agent_shared01", a.agentJwk)).status, 201);
    // A second owner session cannot issue under the same agent id: that would let it speak as another owner's agent.
    const stolen = await issue(b, "agent_shared01", b.agentJwk);
    assert.equal(stolen.status, 409);
    assert.equal((await stolen.json()).error, "agent_id_taken");
    // The binding is in the database, not only in the response.
    const row = await w.DB.prepare("SELECT session, thumb FROM agents WHERE id = ?").bind("agent_shared01").first();
    assert.equal(row.session, a.sessionId);
    assert.equal(row.thumb, await thumbprint(a.agentJwk));
    // The owning session may still rotate its key: a fresh key for the same id is issued.
    const rotated = await generateKeyPair("EdDSA", { extractable: true });
    const rotatedJwk = await exportJWK(rotated.publicKey);
    assert.equal((await issue(a, "agent_shared01", rotatedJwk)).status, 201);
    assert.equal((await w.DB.prepare("SELECT thumb FROM agents WHERE id = ?").bind("agent_shared01").first()).thumb, await thumbprint(rotatedJwk));
    // A different id is untouched.
    assert.equal((await issue(b, "agent_other01", b.agentJwk)).status, 201);
  } finally { await w.close(); }
});

test("hosted agent private keys are sealed at rest and still usable", async () => {
  let n = 0;
  const modelImpl = async () => ({ model: "test-double", response: { candidates: [{ content: { role: "model", parts: n++ === 0 ? [{ functionCall: { name: "discover_service", args: { service: "travel" } } }] : [{ text: "ok" }] } }] } });
  const w = await startWorld({ modelImpl });
  try {
    const s = await session(w);
    const url = `${w.issuer}/api/hosted/runs`;
    const r = await post(url, {}, await s.headers(url, "POST", "{}"));
    assert.equal(r.status, 201);
    const run = await r.json();
    const stored = await w.DB.prepare("SELECT agent_private_jwk FROM hosted_runs WHERE id = ?").bind(run.runId).first();
    assert.ok(isSealedJwk(stored.agent_private_jwk), "the key is sealed, not plaintext JSON");
    assert.ok(!/"d"\s*:/.test(stored.agent_private_jwk), "no private component in the stored value");
    assert.ok(!stored.agent_private_jwk.includes('"crv"'), "no readable JWK fields at all");
    // A step still runs, so the sealed key decrypts: every tool call signs with it.
    const stepUrl = `${w.issuer}/api/hosted/runs/${run.runId}/step`;
    const step = await post(stepUrl, { message: "what does travel offer?" }, await s.headers(stepUrl, "POST", JSON.stringify({ message: "what does travel offer?" })));
    assert.equal(step.status, 200);
    const out = await step.json();
    assert.equal(out.trace[0].tool, "discover_service");
    assert.equal(out.trace[0].result.ok, true);
    // The key never leaves the server in a run read.
    const readUrl = `${w.issuer}/api/hosted/runs/${run.runId}`;
    const read = await (await get(readUrl, await s.headers(readUrl, "GET"))).text();
    assert.ok(!read.includes("agent_private_jwk") && !/"d"\s*:/.test(read));
  } finally { await w.close(); }
});

test("a service's audit log needs an owner proof", async () => {
  const w = await startWorld();
  try {
    const s = await session(w);
    const body = { agentId: "agent_svc_audit01", agentJwk: s.agentJwk, audience: w.travel, capabilities: [{ name: "trip.search", scopes: ["eu"] }] };
    const issued = await (await post(`${w.issuer}/api/credentials`, body, await s.headers(`${w.issuer}/api/credentials`, "POST", JSON.stringify(body)))).json();
    assert.equal((await s.invoke(w, "travel", issued.credential, { agentId: "agent_svc_audit01" })).status, 200);
    for (const svc of ["travel", "documents"]) {
      const anon = await get(`${w[svc]}/api/audit?limit=50`);
      assert.equal(anon.status, 401, svc + " audit must refuse an anonymous read");
      assert.equal((await anon.json()).events, undefined);
    }
    const url = `${w.travel}/api/audit?limit=50`;
    const mine = await get(url, await s.headers(url, "GET"));
    assert.equal(mine.status, 200);
    assert.ok((await mine.json()).events.length > 0);
  } finally { await w.close(); }
});

test("the public chain proof shows integrity without identity", async () => {
  const w = await startWorld();
  try {
    const s = await session(w);
    const body = { agentId: "agent_chain01", agentJwk: s.agentJwk, audience: w.travel, capabilities: [{ name: "trip.search", scopes: ["eu"] }] };
    const issued = await (await post(`${w.issuer}/api/credentials`, body, await s.headers(`${w.issuer}/api/credentials`, "POST", JSON.stringify(body)))).json();
    await s.invoke(w, "travel", issued.credential, { agentId: "agent_chain01" });
    const chain = await (await get(`${w.travel}/api/chain`)).json();
    assert.deepEqual(Object.keys(chain).sort(), ["checked", "first", "last", "length", "note", "service", "valid"]);
    assert.equal(chain.valid, true);
    assert.ok(chain.length > 0);
    assert.match(chain.first, /^[0-9a-f]{64}$/);
    assert.match(chain.last, /^[0-9a-f]{64}$/);
    // Nothing about who did what: no agent id, no capability, no scope, no request id.
    const text = JSON.stringify(chain);
    for (const secret of ["agent_chain01", "trip.search", "eu", "jti", issued.jti]) assert.ok(!text.includes(secret), "chain proof leaks " + secret);
    // The owner still reads the log itself.
    const url = `${w.travel}/api/audit?limit=50`;
    assert.equal((await get(url, await s.headers(url, "GET"))).status, 200);
  } finally { await w.close(); }
});

test("the public chain proof turns invalid when a row is edited", async () => {
  const w = await startWorld();
  try {
    const s = await session(w);
    const body = { agentId: "agent_chain02", agentJwk: s.agentJwk, audience: w.travel, capabilities: [{ name: "trip.search", scopes: ["eu"] }] };
    const issued = await (await post(`${w.issuer}/api/credentials`, body, await s.headers(`${w.issuer}/api/credentials`, "POST", JSON.stringify(body)))).json();
    await s.invoke(w, "travel", issued.credential, { agentId: "agent_chain02" });
    assert.equal((await (await get(`${w.travel}/api/chain`)).json()).valid, true);
    // Rewrite one row the way a database owner could.
    await w.DB.prepare("UPDATE audit SET event = ? WHERE service = 'travel' AND seq = 0").bind(JSON.stringify({ decision: "allow", reason: "edited" })).run();
    const after = await (await get(`${w.travel}/api/chain`)).json();
    assert.equal(after.length, 1);
    assert.equal(after.valid, false);
  } finally { await w.close(); }
});
