/* global console */
// Minimal integration: protect one endpoint with AgentPassport. Run `node examples/minimal-service.mjs` from the repo root.
// A real deployment fetches the issuer's JWKS and revocation status over HTTPS. This demo wires an in-process issuer key.
import { generateKeyPair, exportJWK } from "jose";
import { issueBoundCredential, signHttpRequest, verifyHttpRequest, thumbprint } from "../site/sdk/protocol.js";

const issuerUrl = "https://issuer.example", audience = "https://my-service.example";
const issuer = await generateKeyPair("EdDSA", { extractable: true });
const issuerJwk = { ...(await exportJWK(issuer.publicKey)), alg: "EdDSA" };
issuerJwk.kid = await thumbprint(issuerJwk);
const agent = await generateKeyPair("EdDSA", { extractable: false });
const agentJwk = await exportJWK(agent.publicKey);

const credential = await issueBoundCredential({ issuer: issuerUrl, issuerKey: issuer.privateKey, issuerKid: issuerJwk.kid, subject: "my-agent", agentJwk, audience, capabilities: [{ name: "note.read", scopes: ["public"] }], ttlSeconds: 300 });
const body = JSON.stringify({ capability: "note.read", scope: "public" });
const token = await signHttpRequest({ agentKey: agent.privateKey, agentId: "my-agent", agentKid: await thumbprint(agentJwk), audience, method: "POST", url: audience + "/api/invoke", credential, capability: "note.read", scope: "public", body });

const seen = new Set();
const result = await verifyHttpRequest(token, {
  issuerUrl, audience, method: "POST", url: audience + "/api/invoke", body,
  catalog: { "note.read": { scopes: ["public"], sensitive: [] } },
  getIssuerJwks: async () => ({ keys: [issuerJwk] }),
  isRevoked: async () => false,                       // ask your issuer here, and fail closed if it is unreachable
  claimNonce: async (jti) => !seen.has(jti) && !!seen.add(jti), // use a database with a unique key in production
});
console.log(result.allowed, result.reason);
console.log(result.steps.map((s) => `${s.ok ? "ok " : "NO "} ${s.step}`).join("\n"));
