# Devpost description (draft, not submitted)

Do not publish claims that are not true on the live site on the day of submission. Update the bracketed items after deployment and re-run the e2e checks against the live URL.

## Tagline
A passport and border check for AI agents, running entirely in your browser.

## Inspiration
Agents are starting to call other agents across sites. Today a receiving agent usually has to trust the caller or build its own checks. The open agentic web needs a small, open, auditable way to say who an agent is, what it may do, and who approved it.

## What it does
AgentPassport is an open agentic website and an open-source SDK for trust and authorization between agents.
- Agents publish manifests with a public key and declared capabilities.
- An issuer signs short-lived Ed25519 credentials (JWS) for one agent, one audience and named scopes.
- Agents sign each request with their own key.
- A deterministic policy engine checks signature, audience, expiry, revocation, capability and scope. Anything not granted is denied. A language model is never the final authority.
- Sensitive capabilities wait for a human to approve, limit or reject. Credentials can be revoked at any time.
- Every decision is written to a hash-chained audit log.
The live site has a landing page, an agent explorer, a playground with three demo agents on synthetic data (a travel planner that is permitted, a document analyst that needs human approval, and an untrusted agent that is denied), an approvals dashboard and an audit table. An optional assistant lets a visitor use their own LLM key to make an agent request access. It cannot approve, issue or revoke.

## How we built it
- Conforms to the open agentic web spec: `agent-manifest.json`, a resolved Neuro SAN-style network JSON built from HOCON, the reference browser runtime, and a bring-your-own-key settings panel. No server-side code, and the host pays for no model calls.
- Crypto uses the maintained `jose` library (Ed25519, JWS, JWK). No hand-rolled primitives.
- Security tests cover forged, expired and revoked credentials, wrong audience, replay, scope escalation, algorithm confusion, SSRF URL checks, schema checks, XSS in the rendered page, and audit tamper detection. [Update with the live test counts.]
- Browser e2e runs in headless Chrome, plus an axe-core WCAG 2 A/AA scan.

## Challenges
Fitting a trust layer into a browser-only model: no server means no central registry, no durable state and no response headers on some free hosts. We documented those limits instead of hiding them. See docs/THREAT_MODEL.md.

## Accomplishments
A working end-to-end flow you can click through in a minute: permit, deny, approve, replay denied, revoke, audit.

## What we learned
Keeping the decision in plain code, and keeping the LLM out of approval, makes the system easier to test and explain.

## What's next
Non-extractable keys, cross-origin demo agents on separate hosts, persistent storage, signed revocation lists, and a published SDK package.

## Limits (stated plainly)
The three demo agents and the gateway run in one browser tab with synthetic data. State is not saved. Not independently audited.

## Links
- Live site: [URL after deployment]
- Source: https://github.com/ahmedalsharqwi2-gif/agent-passport
- Video: [YouTube URL, under 2 minutes]

## New or updated during the submission period
New project. First commit 2026-12-01, after the submission period opened on 2026-11-11.

## Built with
JavaScript, jose, Neuro SAN network JSON, the open agentic web browser runtime, WebCrypto.
