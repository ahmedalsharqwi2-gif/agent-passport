# AgentPassport

[![CI](https://github.com/ahmedalsharqwi2-gif/agent-passport/actions/workflows/ci.yml/badge.svg)](https://github.com/ahmedalsharqwi2-gif/agent-passport/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)
[![Live demo](https://img.shields.io/badge/live-demo-brightgreen.svg)](https://agent-passport-7aa.pages.dev)

> Signed, scoped, revocable credentials for AI agents — verified by the service being called, approved by a human when it matters, and recorded in a tamper-evident audit log.

**Keywords:** AI agents, agent authorization, scoped credentials, JWT/JWKS, human-in-the-loop approval, revocation, audit log, Cloudflare Pages, D1.

Open-source trust and authorization layer for AI agents, built as an open agentic website for the Open Agentic Web Challenge. Agents carry signed, scoped credentials. The service they call verifies every request on its own origin and denies anything not granted. A human approves sensitive access and can revoke it. Every decision is logged in a hash-chained audit log.

Live: https://agent-passport-7aa.pages.dev (Cloudflare Pages free tier). Production serves the V2 build (Pages deployment c95c7f81, content of commit 763f8ec; later commits are docs only). Status and evidence: docs/COMPLETION_MATRIX.md. Demo video: docs/video.

## Quick start

```bash
git clone https://github.com/ahmedalsharqwi2-gif/agent-passport.git
cd agent-passport
npm install
npm test
node examples/minimal-service.mjs
```

Node 22 is required. The minimal example needs no deployment, database, account, or network.

## The problem

An agent that can call services needs a way to prove *what* it is allowed to do, not just *who* it claims to be. An API key says "this agent may call everything the key can reach", forever, and the service has to trust the agent's own account of what it is doing. That breaks as soon as one agent acts for several people, or one person delegates several narrow tasks.

AgentPassport turns the grant into a signed, scoped credential: one capability and scope (for example `trip.book` on trip `T-1`), bound to the agent's own key, short-lived, revocable. The service verifies the signature, the issuer, the audience, the revocation state, the holder binding, the request binding and replay on its own origin before it acts. Anything not explicitly granted is denied, and a human can be required to approve sensitive scopes.

## What it builds

Three independently deployed origins, so verification never trusts the caller's origin:

- **AgentPassport** (`site/`, issuer API in `functions/`): the UI, the issuer and the assistant.
- **Passport Travel** (`services/travel`) and **Passport Documents** (`services/documents`): synthetic services, each a Pages Function verifier plus an official agentic website (manifest, network, bridge).
- One Cloudflare D1 database (`schema.sql`, `migrations/`) shared by the three for sessions, approvals, credentials, revocations, replay ids and per-service hash-chained audit.

See docs/ARCHITECTURE.md and docs/SDK.md.

## Team roles: the business owner and the person who configured the agent

The owner session is the business: it holds the owner key, owns the agents, the data and the approvals. An
**operator** is a teammate who builds and configures agents, with their own key and a **ceiling** the owner
sets. The issuer enforces four rules:

- only the owner adds a member, changes a role or changes a ceiling;
- an operator configures an agent only inside its ceiling, checked before any approval row exists;
- an operator cannot approve a sensitive request, even one it raised itself (403 `owner_only`);
- an operator sees and revokes only the requests it made, and never reads the owner's audit log.

So the person who set the agent up is never the person who signs off on it. Try it on the page: **Team** adds
an operator with a ceiling, and **Run the role checks** runs the three refusals live against the issuer.
Tests: `tests/team-roles.test.js`; playground scenarios 14 to 16.

## Run it locally

Needs Node 22. Chrome for the browser checks.

```
npm install
npm test                          # unit, protocol and 16-scenario tests against three real localhost origins
npm run lint
node scripts/dev-world.mjs        # site+issuer :8780, travel :8781, documents :8782, in-memory D1
BASE=http://127.0.0.1:8780/ node scripts/e2e.mjs      # browser e2e (run in another terminal)
SPEC_DIR=/path/to/agentic-web node scripts/build-partners.mjs   # regenerate partner sites
SPEC_DIR=/path/to/agentic-web node scripts/compliance.mjs <live url>
```

`npm test` runs 54 tests across six files (`tests/protocol.test.js`, `security.test.js`, `scenarios.test.js`, `team-roles.test.js`, `hosted.test.js`, `modelproxy.test.js`) on plain `node:test`, with no browser and no network. CI runs the same suite plus lint on every push (`.github/workflows/ci.yml`).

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
site/sdk/                 protocol.js, service.js, issuer.js, client.js, team.js, scenarios.js, catalog.js
functions/api/            issuer API (Cloudflare Pages Function, D1-backed)
services/travel/          Passport Travel: verifier function + agentic website
services/documents/       Passport Documents: verifier function + agentic website
examples/                 minimal-service.mjs (one endpoint, 26 lines), third-party/ (installed-package use)
tests/                    node:test suite: protocol, security, scenarios, team roles, hosted, model proxy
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
   These two projects are **direct-upload**, not Git-connected: a push does not deploy them. Build, then deploy each
   bundle from a directory that holds the static files at its root next to `functions/`. Wrangler reads `functions/`
   from the working directory, so deploying `dist/travel` itself uploads the repository's root `functions/` (the issuer)
   by mistake. For travel:
   `node scripts/build-services.mjs && mkdir -p /tmp/dep && cp -r dist/travel/public/. /tmp/dep/ && cp -r dist/travel/functions /tmp/dep/functions && cd /tmp/dep && npx wrangler pages deploy . --project-name passport-travel --branch dev/v2`
   and the same for `dist/documents` with `--project-name passport-documents`. The production branch of both projects is `dev/v2`.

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


## Architecture at a glance

```text
Human owner ──approves──▶ AgentPassport issuer ──signed scoped credential──▶ AI agent
                                  │                                             │
                                  │ revocation / audit (D1)                     │ signed request
                                  ▼                                             ▼
                         hash-chained audit log                    Service verifier (own origin)
                                                                            │
                                                              grant only if every check passes
```

Verification is deliberately service-side: signature, issuer, audience, expiry, revocation, holder binding, request binding, replay, capability, and scope must all pass. Denial is the default.

## Security model

- Least privilege: one capability and scope per credential, short-lived and revocable.
- Holder binding: a stolen credential alone is not enough; requests are signed with the agent key.
- Replay protection: one-time request identifiers are checked by the service.
- Human approval for sensitive scopes, with revocation available to the owner.
- Separation of duties: a team operator configures agents inside a ceiling the owner sets, and only the owner approves a sensitive request or changes the team.
- Tamper-evident, hash-chained audit records for decisions.
- Honest limits are documented above and in `SECURITY.md` / `docs/THREAT_MODEL.md`; this project is not independently audited.

## Roadmap

- [ ] Publish a versioned SDK package with semantic-versioned releases.
- [ ] Add per-service database isolation for production deployments.
- [ ] Add key-rotation and credential-renewal guides with worked examples.
- [ ] Expand interoperability tests against additional agentic-web services.
- [ ] Independent security review before any production recommendation.

## Contributing

Issues and pull requests are welcome. Please run `npm run lint` and `npm test` before submitting, keep changes scoped, and never commit secrets or real user data. See `CONTRIBUTING.md`.
