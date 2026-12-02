# PR: AgentPassport V2 (dev/v2 into master) - DO NOT MERGE without owner approval

## What it adds
- Service-side credential verification on three independent Cloudflare Pages origins (issuer, travel, documents).
- Hosted real-language-model agent with human approval, scoped credentials, revocation, and a hash-chained audit log.
- 13-scenario playground (scenarios 8 and 9 use a scripted owner decision, labeled), audit export and verify.
- SDK, third-party example (62 lines, 4 files, run from a clean `npm pack` install), threat model, security policy.
- Demo video source (video/v2) and documentation (docs/video).

## Evidence
- Production runs 983804e. `npm test` 26/26. Live UI e2e 24/24 (2026-12-02 02:52 Cairo). Real-model lifecycle 5/5 (docs/compliance/live-real-lifecycle.txt). Compliance script 16/16 on each origin without the spec directory (18/18 earlier with it).
- Chrome axe A/AA 0 violations both themes. Firefox: load and mobile layout only.

## Limits
Shared D1 across the three services; tamper-evident not tamper-proof; credentials reusable until revoked; per-isolate rate limit; model cap 60/day; no independent audit; no published package; video final needs the entrant's own voice.

## Not included
No merge, no promotion, no YouTube upload, no Devpost submission.
