# AgentPassport

Open-source trust and authorization layer for AI agents, built as an open agentic website for the Open Agentic Web Challenge. Agents carry signed, scoped credentials. The service they call verifies every request on its own origin and denies anything not granted. A human approves sensitive access and can revoke it. Every decision is logged in a hash-chained audit log.

Live: https://agent-passport-7aa.pages.dev (Cloudflare Pages free tier). Production serves the V2 build (Pages deployment c95c7f81, content of commit 763f8ec; later commits are docs only). Status and evidence: docs/COMPLETION_MATRIX.md. Demo video: docs/video.

## Architecture
Three independently deployed origins:
- AgentPassport (`site/`, issuer API in `functions/`): the UI, the issuer and the assistant.
- Passport Travel (`services/travel`) and Passport Documents (`services/documents`): synthetic services, each a Pages Function verifier plus an official agentic website (manifest, network, bridge).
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
node examples/minimal-service.mjs # protect one endpoint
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
