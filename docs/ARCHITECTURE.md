# Architecture

```
Browser tab (AgentPassport UI, agents, owner key, agent keys in IndexedDB)
   |  owner-signed requests                 |  agent-signed requests (credential + signature)
   v                                        v
Issuer  (agent-passport-7aa.pages.dev/api)     Passport Travel / Passport Documents (own origins)
   |  JWKS, revocation status  <------------   verify on their own origin, then answer
   +-------------- shared Cloudflare D1 (sessions, approvals, credentials, revocations, nonces, audit) -----------+
```

## Flow
1. The browser creates an owner key and an agent key per demo agent (Ed25519, non-extractable, IndexedDB) and registers the owner's public key as a session.
2. The owner asks the issuer for a credential for an agent: audience (a registered service), capabilities, scopes, TTL up to 900 s. The issuer signs a JWS bound to the agent's public key. Sensitive scopes return 202 and wait for the owner's signed decision. The agent then claims the credential with its own key and the credential carries `appr`.
3. The agent sends a request signed by its key, bound to method, URL, body hash, audience and a one-time id, with the credential inside.
4. The service verifies (see docs/SDK.md for the order), appends to its audit chain, then answers or denies.
5. Revocation: the owner revokes; every service asks the issuer for status on each request.

## Team roles: the business owner and the operator

The owner session is the business: it holds the owner key, owns the data and the agents, and is the only
role that can approve a sensitive request or change the team. An **operator** is a teammate who builds and
configures agents. The owner adds one at `POST /api/team` with a public key and a **ceiling** - the
capabilities and scopes that operator may configure an agent for.

| Rule | Where it is enforced | Evidence |
|---|---|---|
| Only the owner adds a member, changes a role or changes a ceiling | `POST /api/team` requires an owner proof; a member proof gets 403 `owner_only` | tests/team-roles.test.js; scenario 16 |
| An operator configures an agent only inside its ceiling | `POST /api/credentials` and hosted run start compare the request with the member's ceiling before any approval row exists | tests/team-roles.test.js; scenarios 14 and 16 |
| A sensitive request is approved by the owner, never by the operator who raised it | the decision endpoint requires the owner role; a member proof gets 403 `owner_only` and the request stays `pending` | tests/team-roles.test.js; scenario 15 |
| A member key is not an owner key | a member proof is typed `ap-member+jwt`, names its member id, and is verified only against that member row of that session | tests/team-roles.test.js "a member proof is not an owner proof" |
| An operator sees and revokes only what it configured | approvals, credentials, hosted runs and revocations are filtered by `requested_by` for the operator role | tests/team-roles.test.js |

The operator key is generated in the browser and is non-extractable, like the owner and agent keys, so the
demo shows the separation without a server-side account system. Members live in the `members` table; the
`requested_by` column on approvals, credentials and hosted runs records who raised each request.

## Where enforcement lives
In `site/sdk/protocol.js` `verifyHttpRequest`, called by the service handler on the service's own origin. The page only shows results. A request that skips the page still has to pass the service.

## Spec conformance
Each of the three sites has `agent-manifest.json`, a network JSON built by the official `build_network.mjs`, a bridge sharing one public read, and a byte-identical copy of the upstream browser runtime (`runtime/`). The assistants run in the visitor's browser with their own key. The services add server-side verification for the protected resources, which the spec's browser-only agent model does not require.

## Deployment
Cloudflare Pages (free), Pages Functions, D1. Static files are free and unlimited. Functions and D1 share daily free limits, so heavy use returns errors until the reset. No paid plan is used.

## Hosted demo agent
A hosted agent runs a real language model behind a server-side key held as a Pages secret. It signs requests with its own key like any agent, so the services decide, not the model. Its key pair and state live in D1. Model calls are capped at 60 per UTC day. Model calls are retried on provider errors; service operations (booking, approval, revocation) are never retried.

## Trust boundary
The issuer and both services use one D1 database in this deployment. Services still verify signatures and ask the issuer for revocation on their own origin, but they share storage with the issuer. Independent operators would use separate storage.
