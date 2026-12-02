# Verified claims

Each claim the video makes, how it was checked, and where the evidence is. Production at the time of recording: dev/v2 983804e (main, travel and documents projects).

| Claim in the video | Verified how | Evidence |
|---|---|---|
| A real language model ran the flow, not a script | Hosted agent calls a hosted model with server-side key; tool calls came from the model; first take skipped the search step, which a script would not do | recordings/real-agent-execution.mp4, docs/compliance/live-real-lifecycle.txt, scripts/rec-agent log |
| Search allowed, booking denied by the service | Service-side decision "capability trip.book not granted by credential" shown in the page trace | real-agent-execution.mp4 (scene 3) |
| Human approval for one specific trip only | Approval scope shown: trip.book on T-1. NOT claimed as single-use: the credential has no use counter and can book T-1 repeatedly until revoked or expired | site/sdk/hosted.js, catalog.js; narration says "one specific trip only" |
| New narrow credential, simulated booking | Reference SYN-T-1-20270312 returned by the travel service, synthetic data | real-agent-execution.mp4 (scene 4) |
| Revocation, then rejection | Owner clicks Revoke; same booking call returns "credential revoked" from the service | real-agent-execution.mp4 (scene 5) |
| Hash-chained audit, tamper-evident | "Verify live chains" intact on three sources; "Verify an edited copy" returns BROKEN at #1 on an in-memory copy; production rows untouched | audit-verification.mp4. Row hash = sha256 of service, seq, ts, event, prev (site/sdk/http.js). Not claimed tamper-proof |
| Thirteen scenarios | Real playground run: "13 of 13 as expected". Scenarios are scripted; scenarios 8 and 9 use a scripted owner decision. Labeled on screen | security-scenarios.mp4 |
| Developer integration | examples/third-party installed from `npm pack` into an empty directory (0.8 s), run against a local issuer; output captured. 64 lines in 4 files in total (service side config.mjs + server.mjs is 24). The video does NOT say "sixty lines" and does not claim a published package | docs/third-party-run.txt, scene 7 shows real source lines and that output (replayed) |
| Credential fields shown | iss, aud, exp, caps, cnf, appr are the claim names in site/sdk/protocol.js | scene 2 |
| Eight service checks | Step names copied from site/sdk/protocol.js | scene 2 |
| Independent origins | passport-travel.pages.dev and passport-documents.pages.dev are separate Pages projects verifying on their own origin | live e2e 24/24 earlier, compliance 18/18 on all three origins at 3804f00 |

Not claimed: immunity to prompt injection, perfect security, universal interoperability, tamper-proof logs, independent audit, published SDK, real bookings or payments.

Limits to know: the scene 5 and scene 8 footage is sped up (tagged on screen as "Footage sped up ... not real latency"); the developer scene replays captured output of a real local run rather than a live terminal; the scene 6 graphic shows "Verification Failed" slightly before the narration reaches that sentence; the provider name is replaced on screen by "Real Language Model" at recording time (display only). The product page itself, if opened directly, still names the provider.
