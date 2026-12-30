# Completion matrix (V2, updated 2026-12-02 02:55 Cairo)

DONE means evidence is listed and was run. "Local" means Node 22 or headless Chrome against `scripts/dev-world.mjs` (three localhost origins). Production now serves dev/v2 build 3804f00 (Cloudflare deployments issuer 11b867b8, travel a181675c, documents a813261b). Live results from 2026-12-02 01:43 Cairo: browser e2e 24/24 against https://agent-passport-7aa.pages.dev, 13 of 13 playground scenarios across the three live origins, official compliance script 18/18 on each of the three sites. A first live run failed 19/24 (service could not fetch the issuer keys; it failed closed) and was fixed in 3804f00.

| Phase | Requirement | Status | Evidence |
|---|---|---|---|
| 1 | Audit and baseline | DONE | docs/compliance/report.md (earlier version) |
| 2 | Official spec compliance on the live site | DONE live: 18/18 on all three sites (rerun on bc7f3b3) | scripts/compliance.mjs, docs/compliance/report.{md,json} |
| 3 | Real cross-origin interoperability | DONE locally: issuer, travel and documents on three origins, 16 scenarios pass. Partner sites pass the official `build_network.mjs` and `check_partner.mjs`. Live e2e 24/24 | tests/scenarios.test.js, tests/protocol.test.js, check_partner output |
| 3 | Peer wiring of partner networks into the assistant | PARTIAL: partners are deployed and services verify on their own origins (live e2e). Peer wiring in the assistant was not re-checked this pass | live e2e |
| 4 | Service-side enforcement, rate limit, SECURITY.md, THREAT_MODEL.md | DONE locally. Rate limit is per isolate, best effort | docs/THREAT_MODEL.md, SECURITY.md, tests |
| 5 | Persistence and audit export/verify | DONE locally: keys and session in IndexedDB, reload persists, export, verify, edited-copy detection. Local logs are not called tamper-proof | e2e checks |
| 6 | Premium UI, dark and light, responsive, accessible | DONE locally: axe WCAG A/AA 0 violations in both themes, 12/12 visible focus stops, no mobile overflow. No manual screen-reader review | scripts/e2e.mjs, docs/screenshots/local-*.png |
| 7 | 16-scenario playground | DONE locally 16 of 16 (scenarios 8 and 9 use a scripted owner decision, labeled; 14 to 16 cover the owner/operator split). Live run of 13 of 13 was before scenarios 14 to 16 existed | tests/scenarios.test.js, e2e |
| 7b | Team roles: business owner and agent operator | DONE locally: owner-only team changes, operator ceiling enforced before an approval exists, operator refused on a sensitive decision (403 owner_only), operator cannot widen its own access. Browser check of the Team section and scenarios 14 to 16 all pass locally | tests/team-roles.test.js, scenarios 14 to 16, local headless-Chrome run of the Team section |
| 8 | Developer SDK, docs, minimal integration example | DONE locally. Not published to any registry | docs/SDK.md, examples/minimal-service.mjs (run) |
| 9 | Assistant runtime verification with a real provider | DONE live: 13-step lifecycle with a real language model against production, 5/5 (search allowed, booking denied, human approval, booking, revoke, denied). Daily cap 60 calls. Billing status of the key unconfirmed | docs/compliance/live-real-lifecycle.txt |
| 10 | Automated QA | PARTIAL: `npm test` 46/46 on 2026-12-23 (39 before the audit-scope and claim-recovery fixes), `npm test` 27/27 on 2026-12-12, eslint clean on 2026-12-12 (the claim was false until that date: `video/v2/*.mjs` sat outside the lint config, 89 `no-undef` errors; the config now covers `video/**` and three unused variables were removed), e2e 24/24 local, `npm audit` 0 vulnerabilities, secret scan found no secrets. Live UI e2e 24/24 on production (bc7f3b3) at 02:52 Cairo; official compliance script 18/18 on each of the three origins at 02:54 Cairo (SPEC_DIR set). Firefox: page load and mobile layout screenshots only. No real mobile device | local runs, live runs, docs/screenshots/live-firefox-*.png |
| 11 | Submission materials | PARTIAL: description draft in docs/DEVPOST_DESCRIPTION.md. Not submitted | draft |
| 12 | Demo video under 2 min | PARTIAL: three 112.9 s renders and subtitles exist (guide voice is synthetic, rehearsal only). Final needs Ahmed's own voice; not uploaded | docs/video/*, final/ |
| 13 | Commit on dev/v2, PR, redeploy | PARTIAL: production runs Pages deployment c95c7f81 (content of 763f8ec) (deployed from dev/v2). Docs, video pipeline and a UI wording change are on dev/v2 (the default branch); redeploy of the wording change pending Ahmed. PR not opened | git log |

## Known limitations
- Per-isolate rate limit. Cloudflare free-tier daily limits apply and return errors past them.
- Audit chain is tamper-evident, not tamper-proof.
- Owner session is trust-on-first-use.
- Demo agents run in the browser tab; the injection scenario uses a scripted agent.
- Not independently audited.

## Next
1. Ahmed records his voice; retime subtitles and mix; fix no-narration peak.
2. Open the PR (unmerged), judge-style review, promote only with Ahmed's authorization.
3. Firefox interaction tests and a manual screen-reader pass if time allows.
