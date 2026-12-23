// Regression tests for the two defects a security researcher reported on 2026-12-23:
//   1. the audit log was authenticated but not scoped: any owner session read every owner's events;
//   2. a claim marked the approval 'claimed' before issuing, so a failed or lost response burned it for good.
import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPair, exportJWK } from "../site/vendor/jose/index.js";
import { signOwnerProof, thumbprint } from "../site/sdk/protocol.js";
import { startWorld } from "./helpers/world.js";

const post = (url, body, headers = {}) =>
  fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const get = (url, headers = {}) => fetch(url, { headers });

async function session(w, secret) {
  const sessionId = "sess_" + crypto.randomUUID().slice(0, 12);
  const ok = await generateKeyPair("EdDSA", { extractable: false });
  const ownerJwk = await exportJWK(ok.publicKey), ownerKid = await thumbprint(ownerJwk);
  const reg = await post(`${w.issuer}/api/session`, { sessionId, ownerJwk }, secret ? { "x-owner-secret": secret } : {});
  const agent = await generateKeyPair("EdDSA", { extractable: true });
  const agentJwk = await exportJWK(agent.publicKey);
  const headers = async (url, method, body = "") => ({ "x-session": sessionId, "x-owner-proof": await signOwnerProof({ ownerKey: ok.privateKey, sessionId, ownerKid, method, url, body }) });
  const kid = await thumbprint(agentJwk);
  const invoke = async (svc, credential, { agentId, capability = "trip.search", scope = "eu" } = {}) => {
    const url = `${w[svc]}/api/invoke`, body = JSON.stringify({ capability, scope, params: {} });
    const token = await (await import("../site/sdk/protocol.js")).signHttpRequest({ agentKey: agent.privateKey, agentId, agentKid: kid, audience: w[svc], method: "POST", url, credential, capability, scope, body });
    return fetch(url, { method: "POST", headers: { authorization: `AgentPassport ${token}`, "content-type": "application/json" }, body });
  };
  const issue = async (agentId, audience, capabilities) => {
    const body = { agentId, agentJwk, audience, capabilities };
    return post(`${w.issuer}/api/credentials`, body, await headers(`${w.issuer}/api/credentials`, "POST", JSON.stringify(body)));
  };
  return { sessionId, agentJwk, headers, invoke, issue, registerStatus: reg.status, registerBody: await reg.json().catch(() => ({})) };
}

test("one owner's audit read does not return another owner's events", async () => {
  const w = await startWorld();
  try {
    const a = await session(w), b = await session(w);
    const issued = await (await a.issue("agent_iso_owner_a", w.travel, [{ name: "trip.search", scopes: ["eu"] }])).json();
    assert.ok(issued.jti);

    const url = `${w.issuer}/api/audit?limit=200`;
    const mine = await (await get(url, await a.headers(url, "GET"))).json();
    assert.ok(mine.events.some((e) => e.event.agent === "agent_iso_owner_a" && e.event.jti === issued.jti), "owner A must see its own issue event");

    const theirs = await (await get(url, await b.headers(url, "GET"))).json();
    assert.ok(!theirs.events.some((e) => e.event.agent === "agent_iso_owner_a"), "owner B must not see owner A's events");
    assert.ok(!theirs.events.some((e) => e.event.jti === issued.jti), "owner B must not see owner A's credential id");
    // B still reads its own chain: its session registration.
    assert.ok(theirs.events.length > 0);
    assert.ok(theirs.events.every((e) => e.event.decision === "session"), "B sees only its own events");
  } finally { await w.close(); }
});

test("a partner service's audit read is scoped to the credential's owner session", async () => {
  const w = await startWorld();
  try {
    const a = await session(w), b = await session(w);
    const issued = await (await a.issue("agent_svc_iso_a", w.travel, [{ name: "trip.search", scopes: ["eu"] }])).json();
    assert.equal((await a.invoke("travel", issued.credential, { agentId: "agent_svc_iso_a" })).status, 200);

    const url = `${w.travel}/api/audit?limit=200`;
    const mine = await (await get(url, await a.headers(url, "GET"))).json();
    assert.ok(mine.events.some((e) => e.event.agent === "agent_svc_iso_a" && e.event.decision === "allow"));

    const theirs = await (await get(url, await b.headers(url, "GET"))).json();
    assert.deepEqual(theirs.events, [], "another owner reads nothing from the service log");
  } finally { await w.close(); }
});

test("a session registered with no owner gate still reads no other owner's events", async () => {
  const w = await startWorld();
  try {
    const a = await session(w);
    const issued = await (await a.issue("agent_anon_probe", w.travel, [{ name: "trip.search", scopes: ["eu"] }])).json();
    // A stranger with their own key pair, no secret, no invitation.
    const stranger = await session(w);
    assert.equal(stranger.registerStatus, 201);
    const url = `${w.issuer}/api/audit?limit=200`;
    const seen = await (await get(url, await stranger.headers(url, "GET"))).json();
    assert.ok(!seen.events.some((e) => e.event.agent === "agent_anon_probe"), "a stranger must not read the agent id");
    assert.ok(!seen.events.some((e) => e.event.jti === issued.jti), "a stranger must not read the credential id");
  } finally { await w.close(); }
});

test("with OWNER_SESSION_SECRET set, session registration needs the owner secret", async () => {
  const w = await startWorld({ env: { OWNER_SESSION_SECRET: "test-owner-secret" } });
  try {
    const refused = await session(w);
    assert.equal(refused.registerStatus, 401);
    const allowed = await session(w, "test-owner-secret");
    assert.equal(allowed.registerStatus, 201);
  } finally { await w.close(); }
});

test("a claim whose issuance fails gives the approval back, and a retry issues", async () => {
  const w = await startWorld();
  try {
    const a = await session(w);
    const req = await a.issue("agent_claim_recovery", w.documents, [{ name: "doc.read", scopes: ["synthetic:contracts"] }]);
    const { approvalId } = await req.json();
    const decPath = `/api/approvals/${approvalId}/decision`, decBody = JSON.stringify({ decision: "approve" });
    assert.equal((await post(`${w.issuer}${decPath}`, { decision: "approve" }, await a.headers(`${w.issuer}${decPath}`, "POST", decBody))).status, 200);

    const realPrepare = w.DB.prepare.bind(w.DB);
    let fail = true;
    w.DB.prepare = (sql) => {
      if (fail && sql.includes("INSERT INTO credentials")) throw new Error("simulated D1 write failure");
      return realPrepare(sql);
    };
    const claimBody = { approvalId, agentJwk: a.agentJwk };
    const first = await post(`${w.issuer}/api/credentials/claim`, claimBody);
    assert.equal(first.status, 503);

    const listPath = "/api/approvals";
    const rows = (await (await get(`${w.issuer}${listPath}`, await a.headers(`${w.issuer}${listPath}`, "GET"))).json()).approvals;
    assert.equal(rows.find((r) => r.id === approvalId).status, "approved", "the approval must not stay claimed");

    fail = false;
    const second = await post(`${w.issuer}/api/credentials/claim`, claimBody);
    assert.equal(second.status, 201);
    const issued = await second.json();
    assert.equal(issued.status, "issued");
    assert.ok(issued.credential);

    // The response is lost: the same call returns the same credential instead of 409.
    const third = await post(`${w.issuer}/api/credentials/claim`, claimBody);
    assert.equal(third.status, 200);
    const recovered = await third.json();
    assert.equal(recovered.recovered, true);
    assert.equal(recovered.credential, issued.credential);
    assert.equal(recovered.jti, issued.jti);

    // And the recovered credential still works at the service.
    assert.equal((await a.invoke("documents", recovered.credential, { agentId: "agent_claim_recovery", capability: "doc.read", scope: "synthetic:contracts" })).status, 200);
  } finally { await w.close(); }
});

test("a claim that died mid-flight is taken over once its lease runs out", async () => {
  const w = await startWorld();
  try {
    const a = await session(w);
    const { approvalId } = await (await a.issue("agent_claim_stale", w.documents, [{ name: "doc.read", scopes: ["synthetic:contracts"] }])).json();
    const decPath = `/api/approvals/${approvalId}/decision`, decBody = JSON.stringify({ decision: "approve" });
    await post(`${w.issuer}${decPath}`, { decision: "approve" }, await a.headers(`${w.issuer}${decPath}`, "POST", decBody));

    // A live claim in progress is not doubled.
    const claimBody = { approvalId, agentJwk: a.agentJwk };
    await w.DB.prepare("UPDATE approvals SET status = 'claiming', claim_started = ? WHERE id = ?").bind(new Date().toISOString(), approvalId).run();
    assert.equal((await post(`${w.issuer}/api/credentials/claim`, claimBody)).status, 409);

    // A stale one is retried.
    await w.DB.prepare("UPDATE approvals SET claim_started = ? WHERE id = ?").bind(new Date(Date.now() - 10 * 60 * 1000).toISOString(), approvalId).run();
    const retried = await post(`${w.issuer}/api/credentials/claim`, claimBody);
    assert.equal(retried.status, 201);
    assert.equal((await retried.json()).status, "issued");
  } finally { await w.close(); }
});

test("the issuer's public chain proof carries integrity and no identity", async () => {
  const w = await startWorld();
  try {
    const a = await session(w);
    const issued = await (await a.issue("agent_chain_issuer", w.travel, [{ name: "trip.search", scopes: ["eu"] }])).json();
    const chain = await (await get(`${w.issuer}/api/chain`)).json();
    assert.equal(chain.valid, true);
    assert.ok(chain.length > 0);
    const text = JSON.stringify(chain);
    for (const secret of ["agent_chain_issuer", issued.jti, a.sessionId]) assert.ok(!text.includes(secret), "chain proof leaks " + secret);
  } finally { await w.close(); }
});
