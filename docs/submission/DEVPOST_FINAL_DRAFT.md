# Devpost submission: final draft (NOT submitted, NOT uploaded)

Prepared 2026-12-02 for owner review. Fill the two placeholders at submission time: the YouTube link and the final live check.

## Project name
AgentPassport

## Tagline
A passport and border check for AI agents. Services verify every request themselves.

## Elevator pitch (about 200 characters)
Open-source trust layer for AI agents: scoped signed credentials, a human approval step, instant revocation and a hash-chained audit log. Every service checks on its own origin.

## Text description
### Inspiration
Agents are starting to call other agents across sites. Today a receiving agent usually has to trust the caller or build its own checks. The open agentic web needs a small, open, auditable way to say who an agent is, what it may do, and who approved it.

### What it does
AgentPassport is an open agentic website and an open-source SDK for trust and authorization between agents and the services they call.
- Each agent has its own Ed25519 key, kept non-extractable in the browser.
- An issuer signs short-lived credentials (JWS) bound to that key, for one service and named scopes.
- Every request is signed again by the agent, bound to the method, URL, body and a one-time id.
- Two partner services on separate origins, Passport Travel and Passport Documents, verify each request themselves: signature, issuer, audience, expiry, live revocation, replay, scope, and a human-approval claim for sensitive scopes. Anything not granted is denied. A language model is never the final authority.
- Sensitive scopes wait for a human. The owner approves, narrows or rejects with a signature from a browser key, and can revoke at any time.
- Every decision goes in a hash-chained audit log per service. You can export it, verify it, and see an edited copy fail.
The site has an agent explorer, a 13-scenario playground that makes real cross-origin calls (1 valid signed request, 2 invalid signature, 3 expired request, 4 wrong recipient, 5 unauthorized scope, 6 replay, 7 sensitive request awaiting approval, 8 approval, 9 rejection, 10 revocation, 11 request rejected after revocation, 12 real cross-origin service request, 13 prompt-injection attempt), an approvals dashboard, and an audit view. An optional assistant lets a visitor use their own model key to make an agent request access. It cannot approve, issue or revoke. A hosted Live AI Agent, driven by a real language model, runs the full flow on the live site: search allowed, booking denied by the service, human approval for one specific trip, a booking with a synthetic reference, revocation, then denial.

### How we built it
- Open agentic website spec: each of the three sites has `agent-manifest.json`, a network JSON built by the official script, a bridge, and the upstream browser runtime. The optional bring-your-own-key assistant costs the host nothing: its calls go to the provider the visitor chooses. The separate hosted agent uses the project owner's model key on a free tier with a daily quota (the project caps it at 60 model calls per UTC day), with no charge to visitors.
- Crypto only through the maintained `jose` library and WebCrypto. No hand-rolled primitives.
- Cloudflare Pages, Pages Functions and D1, all on free plans.
- Evidence on production (2026-12-02): 26 unit, protocol and scenario tests, 24 live browser checks including axe WCAG A/AA in both themes, 13 of 13 playground scenarios, official compliance script 18/18 on each of the three origins, a real-model lifecycle 5/5, `npm audit` 0 vulnerabilities. A third-party style example (64 lines, 4 files) runs from a clean `npm pack`.

### Challenges
A browser cannot protect a service, so the checks had to live on the service's own origin while the agent model stays in the browser. Free-tier limits and the lack of tamper-proof storage are documented in docs/THREAT_MODEL.md.

### Accomplishments
A flow you can click through in a minute: permit, deny by the service, human approval, revoke, replay rejected, verified audit chain, all across separate origins.

### What we learned
Keeping the decision in plain code, and keeping the LLM out of approval, makes the system easier to test and explain.

### What's next
Signed revocation lists, a published SDK package, hardware-backed owner keys and key recovery.

### Limits, stated plainly
Synthetic data only. Demo agents run in your browser tab; the injection scenario and the owner decisions in scenarios 8 and 9 are scripted and labeled. Credentials are reusable until revoked. The three services share one database in this deployment. The hosted agent is capped at 60 model calls per day. Rate limiting is best effort and the audit log is tamper-evident, not tamper-proof. Not independently audited.

## Try it (testing instructions for judges)
1. Open https://agent-passport-7aa.pages.dev (free, no login, no payment).
2. Real agent: open "Real agent", press Run. A language model acts as a travel agent. Search is allowed, the booking is denied by the service, you approve one specific trip in "Approvals", it books a synthetic reference, then press Revoke and watch the next call get denied.
3. Playground: press "Run all". 16 scenarios call the real services on three separate origins. Scenarios 8 and 9 use a scripted owner decision (labeled); scenarios 14 to 16 show the owner and operator split.
4. Audit: "Verify live chains", then "Verify an edited copy" shows a broken chain on an in-memory copy.
5. The hosted agent shares a daily limit of 60 model calls. When it is used up, the page says so; use "Bring your own key" in the assistant instead. The key stays in your browser.
6. No API key needed: the playground (16 scenarios) and the audit view use no language model, so judges can evaluate the core security functions (signature, expiry, recipient, scope, replay, approval, revocation, audit chain) even when the hosted model quota is used up. Only the hosted agent and the optional assistant use a model.
7. Developers: examples/third-party (64 lines in 4 files) and docs/SDK.md. The SDK is available from the repository only. It is not published on npm. Run `npm ci && npm test` (26 tests).

## Links
- Live site: https://agent-passport-7aa.pages.dev
- Partner services: https://passport-travel.pages.dev and https://passport-documents.pages.dev
- Source (public, Apache-2.0): https://github.com/ahmedalsharqwi2-gif/agent-passport (default branch master, after the approved fast-forward)
- Video: [YouTube URL after owner approval and upload]

## Screenshots
docs/screenshots/live98c-home-dark.png, live98c-home-light.png, live98c-approvals-pending.png, live98c-playground.png, live98c-mobile.png

## New or updated during the submission period
New project. First commit 2026-12-01, after the submission period opened on 2026-11-11.

## Built with
JavaScript, jose, WebCrypto, Cloudflare Pages, Pages Functions, D1, Neuro SAN network JSON, the open agentic web browser runtime, a hosted language model behind a server-side key.

## Video
File: AgentPassport-FINAL-Ahmed-Voice-Subtitled-v3.1.mp4. 119.1 s, 1920x1080, burned-in English subtitles, English SRT/VTT and Arabic SRT in docs/video. Narration in the entrant's own voice. Footage is real recordings of the live site; speed-ups are tagged on screen; the provider name is shown as "Real Language Model".
