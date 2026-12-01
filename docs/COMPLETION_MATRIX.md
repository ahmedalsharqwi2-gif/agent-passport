# Completion matrix (V2, updated 2026-12-02 01:30 Cairo)

DONE means evidence is listed and was run. "Local" means Node 22 or headless Chrome against `scripts/dev-world.mjs` (three localhost origins). Production now serves dev/v2 build 3804f00 (Cloudflare deployments issuer 11b867b8, travel a181675c, documents a813261b). Live results from 2026-12-02 01:43 Cairo: browser e2e 24/24 against https://agent-passport-7aa.pages.dev, 13 of 13 playground scenarios across the three live origins, official compliance script 18/18 on each of the three sites. A first live run failed 19/24 (service could not fetch the issuer keys; it failed closed) and was fixed in 3804f00.

| Phase | Requirement | Status | Evidence |
|---|---|---|---|
| 1 | Audit and baseline | DONE | docs/compliance/report.md (earlier version) |
| 2 | Official spec compliance on the live site | DONE live: 18/18 on all three sites | scripts/compliance.mjs, docs/compliance/report.{md,json} |
| 3 | Real cross-origin interoperability | DONE locally: issuer, travel and documents on three origins, 13 scenarios pass. Partner sites pass the official `build_network.mjs` and `check_partner.mjs`. Live e2e 24/24 | tests/scenarios.test.js, tests/protocol.test.js, check_partner output |
| 3 | Peer wiring of partner networks into the assistant | TODO: needs the deployed partner URLs | none |
| 4 | Service-side enforcement, rate limit, SECURITY.md, THREAT_MODEL.md | DONE locally. Rate limit is per isolate, best effort | docs/THREAT_MODEL.md, SECURITY.md, tests |
| 5 | Persistence and audit export/verify | DONE locally: keys and session in IndexedDB, reload persists, export, verify, edited-copy detection. Local logs are not called tamper-proof | e2e checks |
| 6 | Premium UI, dark and light, responsive, accessible | DONE locally: axe WCAG A/AA 0 violations in both themes, 12/12 visible focus stops, no mobile overflow. No manual screen-reader review | scripts/e2e.mjs, docs/screenshots/local-*.png |
| 7 | 13-scenario playground | DONE locally and live 13 of 13 (scenarios 8 and 9 use a scripted owner decision, labeled) | tests/scenarios.test.js, e2e |
| 8 | Developer SDK, docs, minimal integration example | DONE locally. Not published to any registry | docs/SDK.md, examples/minimal-service.mjs (run) |
| 9 | Assistant runtime verification with a real provider | TODO: needs a model key through a vault link or an Otari login. Not tested | none |
| 10 | Automated QA | PARTIAL: `npm test` 22/22, eslint clean, e2e 24/24 local, `npm audit` 0 vulnerabilities, secret scan found no secrets. Firefox and a real mobile device not tested. Live e2e not run against V2 | local runs |
| 11 | Submission materials | PARTIAL: description draft in docs/DEVPOST_DESCRIPTION.md. Not submitted | draft |
| 12 | 105 to 115 s demo video | NOT DONE: script and narration text drafted (docs/VIDEO_SCRIPT.md). Not recorded. Narration approach is Ahmed's decision | script |
| 13 | Commit on dev/v2, PR, redeploy | PARTIAL: dev/v2 pushed by the integrator up to c59c0ad; later commits are in the bundle. No PR yet. Not deployed | git log |

## Known limitations
- Per-isolate rate limit. Cloudflare free-tier daily limits apply and return errors past them.
- Audit chain is tamper-evident, not tamper-proof.
- Owner session is trust-on-first-use.
- Demo agents run in the browser tab; the injection scenario uses a scripted agent.
- Not independently audited.

## Next
1. Deploy preview and the two partner projects; run live e2e and compliance on the V2 URLs.
2. Wire partner networks as assistant peers; re-run check_partner on the live URLs.
3. Assistant test with a real model (needs a key).
4. Record the video once Ahmed decides how it is narrated.
5. PR, judge-style review, promote to production.
