# Threat model

Scope: the AgentPassport SDK (`site/sdk/index.js`), the demo world (`site/demo.js`) and the page (`site/`). Every "Covered by" entry names a test that exists in the repo. Nothing is claimed beyond those tests.

## Assets
- Decision integrity: only a valid, unexpired, unrevoked credential for the right audience, capability and scope is allowed.
- Human control: approve, limit, reject and revoke are done by the person on the page.
- Audit trail of every decision.
- The visitor's LLM key (held by the reference runtime in browser storage, per the spec).

## Trust boundaries
- Agent manifests and agent output are untrusted text.
- The LLM is untrusted for authorization. It can only call `request_access` and `get_passport_state`. It has no tool to approve, issue or revoke.
- The browser tab is trusted. A compromised tab, extension or device is out of scope.

## Threats and controls
| Threat | Control | Covered by |
|---|---|---|
| Forged credential | EdDSA signature checked against the issuer's registered key | tests/security.test.js "forged credential" |
| Expired or not-yet-valid credential | `exp`, `nbf` enforced by jose | "expired credential" |
| Revoked credential | Revocation list checked on every request | "revoked credential"; demo "revoke" |
| Wrong audience | `aud` must equal the gateway id | "wrong audience" |
| Replay of a signed request | Per-request `jti` cache with a time window | "replay"; e2e "replay denied" |
| Stolen credential used by another agent | Request is signed by the holder; credential `sub` must equal the requester | "subject mismatch" |
| Scope or capability escalation | Exact match against granted capability and scope; deny by default | "scope and capability escalation"; e2e |
| Algorithm confusion (`none`, HS256) | Only EdDSA accepted; header `typ` checked | "alg=none and HS256" |
| Consent bypass | Consent required per capability (function option); only the human-facing `approve` records it | "human consent" tests |
| Consent widening | "limit" can only narrow; a scope limited away becomes a rejection | "limit" test |
| Audit tampering | Hash chain detects edits to stored entries | "audit log chain" |
| SSRF through manifest or JWKS fetch | HTTPS only, no credentials in URL, blocks localhost, private, link-local, integer/hex and IPv6 literal hosts, single-label hosts, `.internal`, `.local`; no redirects; size and time limits | "SSRF guard", "fetchManifest" |
| Malicious manifest content | Strict schema (id pattern, capability names, no private key material), 20 KB limit on pasted JSON | "manifest schema" |
| XSS through manifest text | Rendered with `textContent`; page CSP forbids inline script except a hashed import map | e2e hostile manifest check; CSP no-violation check |
| CSRF | No cookie-authenticated endpoints exist. Consent actions are click handlers on the same page | no test applies |
| Prompt injection via agent output or manifest text | Policy is plain code with no model in the decision path; the assistant has no approve or revoke tool | by design; denial tests show the engine ignores request text |

## Known gaps and limits
- DNS rebinding and redirects to private IPs cannot be fully checked from a browser. The SSRF guard checks the URL as written and refuses redirects. A server-side fetcher would need resolved-IP checks.
- Replay cache, revocations and audit are in tab memory only. A reload resets them. There is no multi-device state.
- The audit chain is tamper-evident for local entries only. Someone who can rewrite the whole log and recompute hashes is not detected.
- Keys are generated in the tab with extractable private keys (needed for the demo). A production design would use non-extractable WebCrypto keys or a hardware-backed store.
- The three agents and the gateway share one tab, so network-level attacks between them are not exercised.
- GitHub Pages cannot send the sandbox-worker CSP header or CORS for public files. A host that supports `_headers` is needed for that.
- The reference runtime stores the visitor's key in the browser, as the spec describes. Any script on the page can read it, so the page loads no third-party scripts.
- Not independently audited. No penetration test was run.
