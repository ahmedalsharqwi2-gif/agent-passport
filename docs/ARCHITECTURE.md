# AgentPassport architecture (draft, 2026-12-01)

Goal: an open-source trust and authorization layer for interactions between AI agents, delivered as a conforming open agentic website (see COMPETITION_COMPLIANCE.md). Static hosting only. No server code.

## Constraint that drives everything
The spec requires browser execution with no server-side code, and a host that pays for no LLM calls. So every component below is client-side JavaScript. Durable state is browser storage (IndexedDB) plus exportable JSON files. Limits are documented, not hidden.

## Components
| Component | Role | Notes |
|---|---|---|
| Agent registry and discovery | Lists agents from `agent-manifest.json` and peer links by URL | No central registry, matching the spec |
| Capability manifests | Per-agent JSON: id, public key (JWK), capabilities, scopes, audiences | JSON Schema validated |
| Issuer | Signs capability credentials as JWS (Ed25519, EdDSA) | Library: `jose` (maintained). Keys via WebCrypto. No custom crypto. |
| Verifier | Checks signature, `iss`, `aud`, `exp`, `nbf`, `jti`, revocation, key from JWKS | JWKS published by each agent site |
| Revocation | Signed revocation list checked on every verify | Stored client-side and exportable |
| Policy engine | Deny by default. Allows a request only if an unexpired credential grants the exact capability and scope for that audience. Pure deterministic code. | An LLM may propose calls but is never the final authority |
| Consent UI | Approve, reject, limit (narrow scope or TTL), revoke | Human decision is recorded in the audit log |
| Audit log | Append-only, hash-chained entries (decision, reason, who, when) | Tamper-evident locally; not a claim of tamper-proof |
| SDK | Small ES module: `issue`, `verify`, `authorize`, `revoke`, `audit` | Published as its own package |
| Pages | Landing, agent explorer, playground, approval dashboard | Plain HTML/CSS/JS |

## Demo agents (three, real code, synthetic data)
1. Travel planner: permitted for `trip.search` scoped to a stated destination set.
2. Document analyst: permitted for `doc.read` on synthetic documents only.
3. Untrusted agent: requests `doc.read` with no credential or out-of-scope credential. Denied and logged.
Flow shown: discovery, verification, scoped authorization, denial, human approval, revocation, audit.

## Data flow
Agent A requests capability C from agent B. B's policy engine fetches A's manifest and JWKS, verifies A's credential, checks audience, scope, expiry, replay (`jti` cache) and revocation, then either denies or raises a consent request. The human decides in the dashboard. The decision, success or failure is appended to the audit log.

## Threat model and tests (each test must exist and pass before it is claimed)
| Threat | Test |
|---|---|
| Forged credential | Wrong-key signature rejected |
| Expired or not-yet-valid | `exp` and `nbf` enforced |
| Revoked | Revocation list hit rejected |
| Wrong audience | `aud` mismatch rejected |
| Replay | Reused `jti` rejected inside the window |
| Scope escalation | Request wider than granted scope denied; `alg: none` and algorithm confusion rejected |
| SSRF | Manifest and JWKS fetch only over HTTPS, no private, loopback or link-local hosts, size and time limits |
| XSS | Untrusted manifest text rendered as text only; strict CSP |
| CSRF | Consent actions need an in-page user gesture and a per-session token. There are no cookie-authenticated endpoints. |
| Injection | Manifest fields validated by schema; no `eval`; prompt-injection text in agent output cannot change policy decisions because policy is not an LLM |

Out of scope and stated as such: a compromised browser, a malicious extension, key theft from a hostile device, durable multi-device state, and any server-side enforcement.

## Milestones
1. Compliance and architecture (this commit).
2. Skeleton: static site, manifest, SDK stubs, schema, CI running tests.
3. Core: issue, verify, policy, revoke, audit with the security tests above.
4. UI: explorer, playground, dashboard.
5. Demo agents, screenshots, README, 2-minute video (under the 2-minute limit), submission by 8 Jan 2027.
