# SDK

The SDK is plain ES modules in `site/sdk/`. It runs unchanged in browsers, Cloudflare Workers and Node 22. It is not published to any registry. Copy the folder or depend on the Git repository.

| Module | Purpose |
|---|---|
| `protocol.js` | `issueBoundCredential`, `signHttpRequest`, `verifyHttpRequest`, `signOwnerProof`, `verifyOwnerProof`, `signMemberProof`, `verifyMemberProof`. Credentials and requests are typed JWS (EdDSA) through `jose`. |
| `service.js` | `createService(...)`: a fetch-style handler that protects `/api/invoke` on a service. |
| `issuer.js` | `createIssuer(...)`: sessions, credentials, approvals, revocation, status, JWKS. |
| `client.js` | `AgentPassportClient`: owner, agent and operator keys (non-extractable), credential requests, signed calls, team management (`addMember`, `team`, `memberRequest`, `operatorCredential`, `operatorDecide`, `operatorTeam`). Takes any key store with async `get/put/delete`. |
| `team.js` | Team roles: `withinCeiling(caps, ceiling)`, the `members` table helpers and `ROLES` (owner, operator). |
| `scenarios.js` | The 16 guided scenarios. Same code in the browser and in tests. |
| `catalog.js`, `resources.js` | What the demo services offer and their synthetic data. |
| `index.js` | Original in-tab SDK: Registry, Authorizer with consent, AuditLog, RevocationList, SSRF guard. |

## Protect an endpoint in a few lines
`examples/minimal-service.mjs` issues a credential, signs a request and verifies it with `verifyHttpRequest`. Run it with `node examples/minimal-service.mjs`. A separate third-party style example (`examples/third-party`, 64 lines in 4 files) was installed from a clean `npm pack` and run; output is in docs/third-party-run.txt. Credentials are scoped to a capability and scope and are reusable until revoked or expired. You supply four things: the issuer JWKS, a revocation check, a one-time-id store and your catalog of capabilities and scopes.

## Verification order
parse request and credential, credential signature, issuer, audience and expiry, revocation, holder binding and request signature, method, URL and body binding, replay, capability and scope against the credential and the service catalog, then the human-approval claim for sensitive scopes. Each step is returned in `steps` so a UI can show it.

## Run your own
Deploy needs a Cloudflare account with D1. See README for the commands. Nothing is sent to an external registry by this repo.
