# Completion matrix (updated 2026-12-01 19:57 Cairo)

Only DONE items have evidence listed. "Verified" means a test in `tests/` passes locally (Node 22, `npm test`). Nothing has been deployed, so nothing is verified in production.

| Area | Requirement | Status | Evidence |
|---|---|---|---|
| Compliance | docs/COMPETITION_COMPLIANCE.md from official rules | DONE (draft, re-check before submit) | file in repo |
| Compliance | Conforming open agentic website: agent-manifest.json, network JSON, runtime, interaction UI, BYOK panel | PARTIAL: all files exist and the skill's `build_network.mjs` passes (one warning: CRUSE off). Chat with a real model not tested (no key). Not deployed. | local build output, headless Chrome load |
| Core | Ed25519/JWS credentials via `jose` | DONE locally | tests/security.test.js |
| Core | Verification: signature, audience, expiry, subject binding | DONE locally | same |
| Core | Revocation | DONE locally | same |
| Core | Deny-by-default policy, scope and capability match | DONE locally | same |
| Core | Human consent (approve, reject, limit) | DONE locally (limit can only narrow; limited-away scope is rejected) | tests/security.test.js |
| Core | Hash-chained audit log | DONE locally (tamper-evident, not tamper-proof) | same |
| Security tests | forged, expired, revoked, wrong audience, replay, scope escalation, alg none/HS256, SSRF guard, schema, escaping | DONE locally (18 SDK tests plus 1 demo test pass) | `npm test` |
| Security tests | Real CSP, CSRF behavior, XSS in rendered pages | PARTIAL: page CSP meta loads with no violations in headless Chrome; UI uses textContent only. No XSS payload test in the rendered page yet; no CSRF test (no cookie endpoints exist) | e2e run |
| Registry | Register, discover by capability, JWKS | PARTIAL: in memory, no UI | code |
| Manifest fetch | HTTPS-only guard with size and timeout limits | PARTIAL: URL literal checks only. DNS rebinding to private IPs cannot be checked in a browser; documented limit | tests |
| Demo agents | Three real agents with flows | DONE locally: permit, scope denial, human approval, untrusted denial, replay denial, revoke, audit | tests/demo.test.js; scripts/e2e.mjs run in headless Chrome |
| UI | Landing, explorer, playground, approval dashboard, audit table | DONE locally (first version, no design review, no accessibility audit yet) | docs/screenshots/local-run.png (local, not production) |
| Hosting | GitHub Pages deployment, tested live | TODO (needs Ahmed's approval to publish) | none |
| Lint/types/e2e | Lint, type checks, browser e2e | PARTIAL: e2e script runs the playground flow in headless Chrome and printed no console errors; no lint or types yet | scripts/e2e.mjs |
| Screenshots | Real screenshots of the live site | TODO | none |
| Video | Under 2 min, YouTube, Ahmed explains | TODO | none |
| Submission | Devpost entry | NOT STARTED, needs Ahmed's go-ahead | none |

## Known limitations
- Persistence is not implemented (in-memory only).
- Replay cache and revocations are per tab; no cross-tab or cross-device state.
- No server-side enforcement by design (spec: no server-side runtime).
- `Registry` trusts manifests it is given; discovery over the network is not yet built.

## Next
1. Rendered-page XSS test, accessibility and visual review, lint.
2. Test chat with a real model key (needs a user-provided key or Otari login).
3. Deployment (needs Ahmed's approval; prefer a host that supports `_headers`).
4. Decide `callerOrigins` for the bridge and the project license.
