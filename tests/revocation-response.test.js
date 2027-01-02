// PS-F-003: a successful status response that is malformed, or that answers for another credential,
// must read as unavailable and fail closed rather than as "not revoked".
import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPair, exportJWK } from "../site/vendor/jose/index.js";
import { signOwnerProof, signHttpRequest, thumbprint } from "../site/sdk/protocol.js";
import { startWorld } from "./helpers/world.js";

const post = (url, body, headers = {}) =>
  fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

async function invokeWith(w, statusBody) {
  const world = await startWorld({
    serviceFetch: async (url, init) => {
      if (String(url).includes("/api/status")) return new Response(JSON.stringify(statusBody), { status: 200, headers: { "content-type": "application/json" } });
      return fetch(url, init);
    },
  });
  try {
    const sessionId = "sess_" + crypto.randomUUID().slice(0, 12);
    const owner = await generateKeyPair("EdDSA", { extractable: false });
    const ownerJwk = await exportJWK(owner.publicKey), ownerKid = await thumbprint(ownerJwk);
    await post(`${world.issuer}/api/session`, { sessionId, ownerJwk });
    const agent = await generateKeyPair("EdDSA", { extractable: true });
    const agentJwk = await exportJWK(agent.publicKey);
    const body = JSON.stringify({ agentId: "agent_revresp", agentJwk, audience: world.travel, capabilities: [{ name: "trip.search", scopes: ["eu"] }] });
    const proof = await signOwnerProof({ ownerKey: owner.privateKey, sessionId, ownerKid, method: "POST", url: `${world.issuer}/api/credentials`, body });
    const issued = await (await post(`${world.issuer}/api/credentials`, JSON.parse(body), { "x-session": sessionId, "x-owner-proof": proof })).json();
    const url = `${world.travel}/api/invoke`, reqBody = JSON.stringify({ capability: "trip.search", scope: "eu", params: {} });
    const token = await signHttpRequest({ agentKey: agent.privateKey, agentId: "agent_revresp", agentKid: await thumbprint(agentJwk), audience: world.travel, method: "POST", url, credential: issued.credential, capability: "trip.search", scope: "eu", body: reqBody });
    const res = await fetch(url, { method: "POST", headers: { authorization: `AgentPassport ${token}`, "content-type": "application/json" }, body: reqBody });
    return { status: res.status, body: await res.json(), jti: issued.jti };
  } finally { await world.close(); }
}

test("a status response without an explicit boolean fails closed", async () => {
  const { status, body } = await invokeWith(null, {});
  assert.equal(status, 503);
  assert.match(String(body.reason), /revocation status unavailable/);
});

test("a status response for a different credential fails closed", async () => {
  const { status, body } = await invokeWith(null, { jti: "someone-else", revoked: false });
  assert.equal(status, 503);
  assert.match(String(body.reason), /revocation status unavailable/);
});
