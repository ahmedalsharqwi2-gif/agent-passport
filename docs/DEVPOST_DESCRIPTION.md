# Devpost description (draft, not submitted)

Draft. Do not publish claims that are not true on the live site on the day of submission. Update the bracketed items after deployment and re-run the e2e checks against the live URL.

## Tagline
A passport and border check for AI agents. Services verify every request themselves.

## Inspiration
Agents are starting to call other agents across sites. Today a receiving agent usually has to trust the caller or build its own checks. The open agentic web needs a small, open, auditable way to say who an agent is, what it may do, and who approved it.

## What it does
AgentPassport is an open agentic website and an open-source SDK for trust and authorization between agents and the services they call.
- Each agent has its own Ed25519 key, kept non-extractable in the browser.
- An issuer signs short-lived credentials (JWS) bound to that key, for one service and named scopes.
- Every request is signed again by the agent, bound to the method, URL, body and a one-time id.
- Two partner services on separate origins, Passport Travel and Passport Documents, verify each request themselves: signature, issuer, audience, expiry, live revocation, replay, scope, and a human-approval claim for sensitive scopes. Anything not granted is denied. A language model is never the final authority.
- Sensitive scopes wait for a human. The owner approves, narrows or rejects with a signature from a browser key, and can revoke at any time.
- Every decision goes in a hash-chained audit log per service. You can export it, verify it, and see an edited copy fail.
The site has an agent explorer, a 13-scenario playground that makes real cross-origin calls (bad signature, expired, wrong recipient, unauthorized scope, replay, approval waiting, approval, rejection, revocation, rejected after revocation, real cross-origin call, prompt injection), an approvals dashboard, and an audit view. An optional assistant lets a visitor use their own model key to make an agent request access. It cannot approve, issue or revoke.

## How we built it
- Open agentic website spec: each of the three sites has `agent-manifest.json`, a network JSON built by the official script, a bridge, and the upstream browser runtime. The host pays for no model calls.
- Crypto only through the maintained `jose` library and WebCrypto. No hand-rolled primitives.
- Cloudflare Pages, Pages Functions and D1, all on free plans.
- [Update with live numbers after deployment.] Local evidence: 22 unit, protocol and scenario tests, 24 browser checks including axe WCAG A/AA in both themes, `npm audit` 0 vulnerabilities.

## Challenges
A browser cannot protect a service, so the checks had to live on the service's own origin while the agent model stays in the browser. Free-tier limits and the lack of tamper-proof storage are documented in docs/THREAT_MODEL.md.

## Accomplishments
A flow you can click through in a minute: permit, deny by the service, human approval, revoke, replay rejected, verified audit chain, all across separate origins.

## What we learned
Keeping the decision in plain code, and keeping the LLM out of approval, makes the system easier to test and explain.

## What's next
Signed revocation lists, a published SDK package, hardware-backed owner keys and key recovery.

## Limits (stated plainly)
Synthetic data only. Demo agents run in your browser tab and the injection scenario uses a scripted agent. Rate limiting is best effort and the audit log is tamper-evident, not tamper-proof. Not independently audited.

## Links
- Live site: [URL after deployment]
- Source: https://github.com/ahmedalsharqwi2-gif/agent-passport
- Video: [YouTube URL, under 2 minutes]

## New or updated during the submission period
New project. First commit 2026-12-01, after the submission period opened on 2026-11-11.

## Built with
JavaScript, jose, WebCrypto, Cloudflare Pages, Pages Functions, D1, Neuro SAN network JSON, the open agentic web browser runtime.
