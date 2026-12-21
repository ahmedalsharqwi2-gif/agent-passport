# AgentPassport

Open-source trust and authorization layer for AI agents, built as an open agentic website for the Open Agentic Web Challenge. Agents carry signed, scoped credentials. The service they call verifies every request on its own origin and denies anything not granted. A human approves sensitive access and can revoke it. Every decision is logged in a hash-chained audit log.

Live: https://agent-passport-7aa.pages.dev (Cloudflare Pages free tier). Production serves the V2 build (Pages deployment c95c7f81, content of commit 763f8ec; later commits are docs only). Status and evidence: docs/COMPLETION_MATRIX.md. Demo video: docs/video.

## The problem

An agent that can call services needs a way to prove *what* it is allowed to do, not just *who* it claims to be. An API key says "this agent may call everything the key can reach", forever, and the service has to trust the agent's own account of what it is doing. That breaks as soon as one agent acts for several people, or one person delegates several narrow tasks.

AgentPassport turns the grant into a signed, scoped credential: one capability and scope (for example `trip.book` on trip `T-1`), bound to the agent's own key, short-lived, revocable. The service verifies the signature, the issuer, the audience, the revocation state, the holder binding, the request binding and replay on its own origin before it acts. Anything not explicitly granted is denied, and a human can be required to approve sensitive scopes.

## What it builds

Three independently deployed origins, so verification never trusts the caller's origin:

- **AgentPassport** (`site/`, issuer API in `functions/`): the UI, the issuer and the assistant.
- **Passport Travel** (`services/travel`) and **Passport Documents** (`services/documents`): synthetic services, each a Pages Function verifier plus an official agentic website (manifest, network, bridge).
- One Cloudflare D1 database (`schema.sql`, `migrations/`) shared by the three for sessions, approvals, credentials, revocations, replay ids and per-service hash-chained audit.

See docs/ARCHITECTURE.md and docs/SDK.md.

## Run it locally

Needs Node 22. Chrome for the browser checks.

```
npm install
npm test                          # unit, protocol and 13-scenario tests against three real localhost origins
npm run lint
node scripts/dev-world.mjs        # site+issuer :8780, travel :8781, documents :8782, in-memory D1
BASE=http://127.0.0.1:8780/ node scripts/e2e.mjs      # browser e2e (run in another terminal)
SPEC_DIR=/path/to/agentic-web node scripts/build-partners.mjs   # regenerate partner sites
SPEC_DIR=/path/to/agentic-web node scripts/compliance.mjs <live url>
```

`npm test` runs 32 tests across five files (`tests/protocol.test.js`, `security.test.js`, `scenarios.test.js`, `hosted.test.js`, `modelproxy.test.js`) on plain `node:test`, with no browser and no network. CI runs the same suite plus lint on every push (`.github/workflows/ci.yml`).

## Example: one request end to end

`examples/minimal-service.mjs` is the smallest useful integration: it issues a credential for one capability, signs a request with the agent's key, and verifies it the way a real service does. It runs with no deployment, no database and no network:

```
$ node examples/minimal-service.mjs
true granted
ok  parse request and credential
ok  credential signature, issuer, audience, expiry
ok  revocation status
ok  holder binding and request signature
ok  request binding
ok  replay check
ok  capability and scope
```

The caller supplies four things to `verifyHttpRequest`: the issuer JWKS, a revocation check, a one-time-id store, and the service's own catalog of capabilities and scopes. Denial is the default: change the capability in the signed body, or reuse a request id, and the same call returns `false` with the failing step named. `examples/third-party` is the same shape as an installed package (5 small files), installed from a clean `npm pack`; its output is in docs/third-party-run.txt.

## Repository layout

```
site/                     main app: UI, client SDK, issuer wiring, static assets
site/sdk/                 protocol.js, service.js, issuer.js, client.js, scenarios.js, catalog.js
functions/api/            issuer API (Cloudflare Pages Function, D1-backed)
services/travel/          Passport Travel: verifier function + agentic website
services/documents/       Passport Documents: verifier function + agentic website
examples/                 minimal-service.mjs (one endpoint, 26 lines), third-party/ (installed-package use)
tests/                    node:test suite: protocol, security, scenarios, hosted, model proxy
scripts/                  dev-world.mjs, e2e.mjs, e2e-real.mjs, build-services.mjs, compliance.mjs, gen-issuer-key.mjs
migrations/, schema.sql   D1 schema and migrations
docs/                     architecture, SDK, threat model, completion matrix, compliance, video script
video/                    demo recording sources
```

## Deploy (free tier)

1. Create a D1 database and apply `schema.sql`.
2. `node scripts/gen-issuer-key.mjs /tmp/issuer.jwk.json`, put the printed public JWK in `site/.well-known/jwks.json`, upload the private file as the `ISSUER_PRIVATE_JWK` Pages secret, then delete it.
3. Main project: bind D1 as `DB`; set `APP_ORIGINS` and `SERVICE_ORIGINS`.
4. `node scripts/build-services.mjs`, then deploy `dist/travel` and `dist/documents` as two Pages projects with `DB`, `ISSUER_URL` and `APP_ORIGINS`.

Nothing here publishes to an external package registry.

## Honest limits

- All data is synthetic and nothing is really booked or paid. Demo agents run in your browser tab. The injection scenario and the owner decisions in scenarios 8 and 9 are scripted and labeled. A separate hosted demo agent uses a real language model (server-side key, 60 calls per day).
- The page's own assistant runs with no visitor key through the site's router (`/api/llm/v1`, `publisher_funded`): the issuer adds the project key on the server and stops at a shared daily cap (`LLM_DAILY_CAP`, default 300) with a chat message asking for the visitor's own key.
- A credential is scoped to one capability and scope (for example trip.book on trip T-1). It is reusable until it expires or is revoked, so it is not single-use.
- The three services share one D1 database in this deployment. See docs/THREAT_MODEL.md.
- Rate limiting is per isolate and best effort. Free-tier limits apply.
- The audit log is tamper-evident (it detects edits to a copy), not tamper-proof.
- Not independently audited. See SECURITY.md and docs/THREAT_MODEL.md.

Docs: docs/COMPETITION_COMPLIANCE.md, docs/ARCHITECTURE.md, docs/SDK.md. License: Apache-2.0.
