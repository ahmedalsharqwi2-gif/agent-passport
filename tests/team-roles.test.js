// Team roles: the business owner and the operators who configure the owner's agents.
// These tests are the evidence for the four rules the split rests on:
//   1. only the owner changes the team, the roles and the ceilings;
//   2. an operator configures an agent only inside the ceiling the owner set;
//   3. an operator cannot approve a sensitive request, even one it raised itself;
//   4. a member proof is never accepted as an owner proof.
import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPair, exportJWK } from "../site/vendor/jose/index.js";
import { signOwnerProof, signMemberProof, signHttpRequest, thumbprint } from "../site/sdk/protocol.js";
import { credentialClaims } from "../site/sdk/client.js";
import { startWorld } from "./helpers/world.js";

const post = (url, body, headers = {}) =>
  fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const get = (url, headers = {}) => fetch(url, { headers });
const json = async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) });

async function world() {
  const w = await startWorld();
  const sessionId = "sess_" + crypto.randomUUID().slice(0, 12);
  const ok = await generateKeyPair("EdDSA", { extractable: false });
  const ownerJwk = await exportJWK(ok.publicKey), ownerKid = await thumbprint(ownerJwk);
  const reg = await post(`${w.issuer}/api/session`, { sessionId, ownerJwk });
  assert.equal(reg.status, 201);

  const ownerHeaders = async (url, method, body = "") => ({ "x-session": sessionId, "x-owner-proof": await signOwnerProof({ ownerKey: ok.privateKey, sessionId, ownerKid, method, url, body }) });
  const owner = async (method, path, body) => {
    const url = w.issuer + path, text = method === "POST" ? JSON.stringify(body ?? {}) : "";
    return json(await fetch(url, { method, headers: { "content-type": "application/json", ...(await ownerHeaders(url, method, text)) }, body: method === "POST" ? text : undefined }));
  };

  // A team member: their own non-extractable key, and a proof signed per request.
  const member = async (memberId, memberJwk, memberKid) => {
    const headers = async (url, method, body = "", as = memberId) => ({
      "x-session": sessionId, "x-member": as,
      "x-member-proof": await signMemberProof({ memberKey: memberKey.privateKey, sessionId, memberId: as, memberKid, method, url, body }),
    });
    const memberKey = await generateKeyPair("EdDSA", { extractable: false });
    const jwk = memberJwk || await exportJWK(memberKey.publicKey);
    const kid = memberKid || await thumbprint(jwk);
    const call = async (method, path, body, as) => {
      const url = w.issuer + path, text = method === "POST" ? JSON.stringify(body ?? {}) : "";
      return json(await fetch(url, { method, headers: { "content-type": "application/json", ...(await headers(url, method, text, as)) }, body: method === "POST" ? text : undefined }));
    };
    return { id: memberId, jwk, kid, call };
  };

  const agent = async (id) => {
    const kp = await generateKeyPair("EdDSA", { extractable: false });
    const jwk = await exportJWK(kp.publicKey);
    return { id, key: kp.privateKey, jwk, kid: await thumbprint(jwk) };
  };
  const invoke = async (svc, a, credential, { capability, scope }) => {
    const url = `${w[svc]}/api/invoke`, body = JSON.stringify({ capability, scope, params: {} });
    const token = await signHttpRequest({ agentKey: a.key, agentId: a.id, agentKid: a.kid, audience: w[svc], method: "POST", url, credential, capability, scope, body });
    return json(await fetch(url, { method: "POST", headers: { authorization: `AgentPassport ${token}`, "content-type": "application/json" }, body }));
  };
  return { w, sessionId, owner, member, agent, invoke };
}

test("the owner adds an operator, and the operator configures an agent inside its ceiling", async () => {
  const { w, owner, member, agent, invoke } = await world();
  try {
    const op = await member("op_team_1");
    const added = await owner("POST", "/api/team", { memberId: op.id, memberJwk: op.jwk, role: "operator", ceiling: [{ name: "trip.search", scopes: ["eu"] }] });
    assert.equal(added.status, 201);
    assert.equal(added.body.member.role, "operator");

    const team = await owner("GET", "/api/team");
    assert.equal(team.body.role, "owner");
    assert.deepEqual(team.body.members.map((m) => m.id), ["op_team_1"]);

    const a = await agent("op_agent_1");
    const cred = await op.call("POST", "/api/credentials", { agentId: a.id, agentJwk: a.jwk, audience: w.travel, capabilities: [{ name: "trip.search", scopes: ["eu"] }], ttlSeconds: 300 });
    assert.equal(cred.status, 201);
    assert.equal(cred.body.status, "issued");

    const call = await invoke("travel", a, cred.body.credential, { capability: "trip.search", scope: "eu" });
    assert.equal(call.status, 200);
    assert.equal(call.body.allowed, true);

    // The operator sees itself in the team, not the whole roster.
    const mine = await op.call("GET", "/api/team");
    assert.equal(mine.body.role, "operator");
    assert.deepEqual(mine.body.members.map((m) => m.id), ["op_team_1"]);
  } finally { await w.close(); }
});

test("an operator cannot approve a sensitive request it raised; the owner can", async () => {
  const { w, owner, member, agent, invoke } = await world();
  try {
    const op = await member("op_team_2");
    await owner("POST", "/api/team", { memberId: op.id, memberJwk: op.jwk, ceiling: [{ name: "doc.read", scopes: ["synthetic:contracts"] }] });

    const a = await agent("op_agent_2");
    const req = await op.call("POST", "/api/credentials", { agentId: a.id, agentJwk: a.jwk, audience: w.documents, capabilities: [{ name: "doc.read", scopes: ["synthetic:contracts"] }], ttlSeconds: 300 });
    assert.equal(req.status, 202);
    assert.equal(req.body.status, "pending_approval");
    assert.equal(req.body.requestedBy, "op_team_2");
    const approvalId = req.body.approvalId;

    // The operator who configured the agent tries to sign off on its own request.
    const denied = await op.call("POST", `/api/approvals/${approvalId}/decision`, { decision: "approve" });
    assert.equal(denied.status, 403);
    assert.equal(denied.body.error, "owner_only");
    assert.equal((await owner("GET", `/api/approvals/${approvalId}`)).body.status, "pending", "the request is still waiting for the owner");

    // Only the owner's key moves it.
    const approved = await owner("POST", `/api/approvals/${approvalId}/decision`, { decision: "approve" });
    assert.equal(approved.status, 200);
    assert.equal(approved.body.status, "approved");

    const claim = await json(await post(`${w.issuer}/api/credentials/claim`, { approvalId, agentJwk: a.jwk }));
    assert.equal(claim.status, 201);
    const call = await invoke("documents", a, claim.body.credential, { capability: "doc.read", scope: "synthetic:contracts" });
    assert.equal(call.status, 200);
    assert.equal(call.body.allowed, true);
    const appr = credentialClaims(claim.body.credential)?.appr;
    assert.ok(appr?.id, "the credential carries the owner's approval claim");

    const audit = await owner("GET", "/api/audit?limit=200");
    const events = audit.body.events.map((e) => e.event);
    assert.ok(events.some((e) => e.decision === "approval_denied_role" && e.by === "op_team_2" && e.approvalId === approvalId), "the refused operator approval is in the audit log");
    assert.ok(events.some((e) => e.decision === "human_approve" && e.approvalId === approvalId), "the owner's approval is in the audit log");
  } finally { await w.close(); }
});

test("an operator cannot widen its own permissions, add a member, or raise its ceiling", async () => {
  const { w, owner, member, agent } = await world();
  try {
    const op = await member("op_team_3");
    await owner("POST", "/api/team", { memberId: op.id, memberJwk: op.jwk, ceiling: [{ name: "trip.search", scopes: ["eu"] }] });

    // (a) ask for a scope the owner did not delegate
    const a = await agent("op_agent_3");
    const outside = await op.call("POST", "/api/credentials", { agentId: a.id, agentJwk: a.jwk, audience: w.travel, capabilities: [{ name: "trip.search", scopes: ["mena"] }], ttlSeconds: 300 });
    assert.equal(outside.status, 403);
    assert.equal(outside.body.error, "outside_ceiling");

    // (b) try to raise its own ceiling by re-posting its own member record
    const selfRaise = await op.call("POST", "/api/team", { memberId: op.id, memberJwk: op.jwk, ceiling: [{ name: "trip.book", scopes: ["T-1"] }] });
    assert.equal(selfRaise.status, 403);
    assert.equal(selfRaise.body.error, "owner_only");

    // (c) try to add another operator of its own
    const other = await member("op_team_3b");
    const addOther = await op.call("POST", "/api/team", { memberId: other.id, memberJwk: other.jwk, ceiling: [{ name: "trip.book", scopes: ["T-1"] }] });
    assert.equal(addOther.status, 403);
    assert.equal(addOther.body.error, "owner_only");

    // Nothing changed: the ceiling is still the owner's, and no second member exists.
    const team = await owner("GET", "/api/team");
    assert.deepEqual(team.body.members.map((m) => m.id), ["op_team_3"]);
    assert.deepEqual(team.body.members[0].ceiling, [{ name: "trip.search", scopes: ["eu"] }]);
  } finally { await w.close(); }
});

test("a member proof is not an owner proof", async () => {
  const { w, owner, member } = await world();
  try {
    const op = await member("op_team_4");
    await owner("POST", "/api/team", { memberId: op.id, memberJwk: op.jwk, ceiling: [{ name: "trip.search", scopes: ["eu"] }] });

    const audit = await op.call("GET", "/api/audit?limit=50");
    assert.equal(audit.status, 403);
    assert.equal(audit.body.error, "owner_only");

    // A proof that names a different member than the header does not verify.
    const spoof = await op.call("GET", "/api/team", undefined, "op_team_4b");
    assert.equal(spoof.status, 401);
  } finally { await w.close(); }
});

test("an operator sees only its own requests, and revokes only what it configured", async () => {
  const { w, owner, member, agent } = await world();
  try {
    const op = await member("op_team_5");
    await owner("POST", "/api/team", { memberId: op.id, memberJwk: op.jwk, ceiling: [{ name: "trip.search", scopes: ["eu"] }] });

    const ownerAgent = await agent("owner_agent_5");
    const ownerCred = await owner("POST", "/api/credentials", { agentId: ownerAgent.id, agentJwk: ownerAgent.jwk, audience: w.travel, capabilities: [{ name: "trip.search", scopes: ["eu"] }] });
    assert.equal(ownerCred.status, 201);

    const opAgent = await agent("op_agent_5");
    const opCred = await op.call("POST", "/api/credentials", { agentId: opAgent.id, agentJwk: opAgent.jwk, audience: w.travel, capabilities: [{ name: "trip.search", scopes: ["eu"] }] });
    assert.equal(opCred.status, 201);

    const mine = await op.call("GET", "/api/credentials");
    assert.deepEqual(mine.body.credentials.map((c) => c.sub), ["op_agent_5"], "the operator does not see the owner's credentials");
    const all = await owner("GET", "/api/credentials");
    assert.equal(all.body.credentials.length, 2);

    const notMine = await op.call("POST", "/api/revocations", { jti: ownerCred.body.jti });
    assert.equal(notMine.status, 404);
    const revoked = await op.call("POST", "/api/revocations", { jti: opCred.body.jti });
    assert.equal(revoked.status, 200);
    assert.deepEqual(revoked.body.revoked, [opCred.body.jti]);
  } finally { await w.close(); }
});
