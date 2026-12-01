# Completion matrix (updated 2026-12-01 19:52 Cairo)

Only DONE items have evidence listed. "Verified" means a test in `tests/` passes locally (Node 22, `npm test`). Nothing has been deployed, so nothing is verified in production.

| Area | Requirement | Status | Evidence |
|---|---|---|---|
| Compliance | docs/COMPETITION_COMPLIANCE.md from official rules | DONE (draft, re-check before submit) | file in repo |
| Compliance | Conforming open agentic website: agent-manifest.json, network JSON, runtime, interaction UI, BYOK panel | TODO | none |
| Core | Ed25519/JWS credentials via `jose` | DONE locally | tests/security.test.js |
| Core | Verification: signature, audience, expiry, subject binding | DONE locally | same |
| Core | Revocation | DONE locally | same |
| Core | Deny-by-default policy, scope and capability match | DONE locally | same |
| Core | Human consent (approve, reject; limit narrows only) | PARTIAL: approve/reject tested; "limit" path is not tested | same |
| Core | Hash-chained audit log | DONE locally (tamper-evident, not tamper-proof) | same |
| Security tests | forged, expired, revoked, wrong audience, replay, scope escalation, alg none/HS256, SSRF guard, schema, escaping | DONE locally (16 tests pass) | `npm test` |
| Security tests | Real CSP, CSRF behavior, XSS in rendered pages | TODO: needs the UI; today only `escapeHtml` is unit tested | none |
| Registry | Register, discover by capability, JWKS | PARTIAL: in memory, no UI | code |
| Manifest fetch | HTTPS-only guard with size and timeout limits | PARTIAL: URL literal checks only. DNS rebinding to private IPs cannot be checked in a browser; documented limit | tests |
| Demo agents | Three real agents with flows | TODO | none |
| UI | Landing, explorer, playground, approval dashboard | TODO | none |
| Hosting | GitHub Pages deployment, tested live | TODO (needs Ahmed's approval to publish) | none |
| Lint/types/e2e | Lint, type checks, browser e2e | TODO | none |
| Screenshots | Real screenshots of the live site | TODO | none |
| Video | Under 2 min, YouTube, Ahmed explains | TODO | none |
| Submission | Devpost entry | NOT STARTED, needs Ahmed's go-ahead | none |

## Known limitations
- Persistence is not implemented (in-memory only).
- Replay cache and revocations are per tab; no cross-tab or cross-device state.
- No server-side enforcement by design (spec: no server-side runtime).
- `Registry` trusts manifests it is given; discovery over the network is not yet built.

## Next
1. Network JSON, agent-manifest.json, copy the reference runtime (check path and licence first).
2. UI pages and three demo agents.
3. Lint, e2e, CSP/CSRF/XSS tests in a real browser.
