// The service must fail closed when it cannot read revocation status from the issuer.
// No live service is touched: the failing fetch is injected here.
import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPair, exportJWK } from "../site/vendor/jose/index.js";
import { signOwnerProof, signHttpRequest, thumbprint } from "../site/sdk/protocol.js";
import { startWorld } from "./helpers/world.js";

const post = (url, body, headers = {}) =>
  fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

test("issuer outage: an otherwise valid credential is refused, not allowed", async () => {
  const w = await startWorld({
    serviceFetch: async (url, init) => {
      if (String(url).includes("/api/status")) return new Response("issuer down", { status: 503 });
      return fetch(url, init);
    },
  });
  try {
    const sessionId = "sess_" + crypto.randomUUID().slice(0, 12);
    const owner = await generateKeyPair("EdDSA", { extractable: false });
    const ownerJwk = await exportJWK(owner.publicKey), ownerKid = await thumbprint(ownerJwk);
    assert.ok([200, 201].includes((await post(`${w.issuer}/api/session`, { sessionId, ownerJwk })).status));

    const agent = await generateKeyPair("EdDSA", { extractable: true });
    const agentJwk = await exportJWK(agent.publicKey);
    const body = JSON.stringify({ agentId: "agent_outage", agentJwk, audience: w.travel, capabilities: [{ name: "trip.search", scopes: ["eu"] }] });
    const proof = await signOwnerProof({ ownerKey: owner.privateKey, sessionId, ownerKid, method: "POST", url: `${w.issuer}/api/credentials`, body });
    const issued = await (await post(`${w.issuer}/api/credentials`, JSON.parse(body), { "x-session": sessionId, "x-owner-proof": proof })).json();
    assert.ok(issued.credential, "credential issued before the outage");

    const url = `${w.travel}/api/invoke`;
    const reqBody = JSON.stringify({ capability: "trip.search", scope: "eu", params: {} });
    const token = await signHttpRequest({
      agentKey: agent.privateKey, agentId: "agent_outage", agentKid: await thumbprint(agentJwk),
      audience: w.travel, method: "POST", url, credential: issued.credential,
      capability: "trip.search", scope: "eu", body: reqBody,
    });
    const res = await fetch(url, { method: "POST", headers: { authorization: `AgentPassport ${token}`, "content-type": "application/json" }, body: reqBody });
    const out = await res.json();
    assert.equal(res.status, 503, `expected 503 fail-closed, got ${res.status}`);
    assert.match(String(out.reason), /revocation status unavailable, failing closed/);
    assert.equal(out.allowed, false);
  } finally {
    await w.close();
  }
});
