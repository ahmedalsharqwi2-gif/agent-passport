# Threat model (V2)

Scope: the issuer API (`site/sdk/issuer.js`), the two service verifiers (`site/sdk/service.js`, wired in `services/*/functions`), the wire protocol (`site/sdk/protocol.js`), the browser client (`site/sdk/client.js`), the page (`site/app.js`) and the original in-tab SDK (`site/sdk/index.js`). Every "Covered by" entry names a test in the repo. Nothing is claimed beyond those tests. "Local" means run against three localhost origins in Node. Production status is in COMPLETION_MATRIX.md.

## Assets
- Decision integrity: a request succeeds only with a valid, unexpired, unrevoked credential for this service, capability and scope, signed by the key the credential is bound to.
- Human control: approving, rejecting and revoking require the owner's signature.
- Audit trail of every decision.
- The visitor's model key (held by the reference runtime in browser storage, per the spec).

## Trust boundaries
- The partner service is the enforcement point. The browser is not trusted to protect a service: a denial shown only in the page would not protect anything. Each service verifies on its own origin.
- The issuer is the single trust root. Services fetch its public keys and ask it for revocation status on every request.
- Agent output, manifests and document text are untrusted data. The language model has no tool to approve, issue or revoke and is never in the decision path.
- A compromised browser profile, extension or device is out of scope. It could use the keys stored for that profile.

## Threats and controls
| Threat | Control | Covered by |
|---|---|---|
| Forged credential | EdDSA signature checked against the issuer JWKS | security.test.js "forged credential"; protocol.test.js (wrong key) |
| Request signed by a different key than the credential is bound to | Credential carries `cnf.jwk`; request must verify under it | protocol.test.js "wrong key"; scenario 2 |
| Expired credential or request | `exp` and `nbf` checked by jose, 30 s clock tolerance, request lifetime capped at 120 s | protocol.test.js "expired"; scenario 3 |
| Wrong recipient | `aud` must equal the service origin | protocol.test.js (travel credential to documents); scenario 4 |
| Replay | One-time `jti` stored in D1 with a unique key; second use returns 409 | protocol.test.js; scenario 6 |
| Request tampering | Signed method, URL and body hash; body must match the signed capability and scope | protocol.test.js "body tamper" |
| Scope or capability escalation | Must be in both the credential and the service catalog; deny by default | scenario 5; protocol.test.js |
| Sensitive scope without a human | Service requires an `appr` claim, which the issuer adds only after the owner approves | scenarios 7 to 9; protocol.test.js |
| Agent approves itself | Decision endpoint requires an owner signature | protocol.test.js "agent cannot self-approve" |
| A team operator approves the sensitive request it raised | The decision endpoint requires the owner role; a member proof is refused with 403 `owner_only` and the request stays pending | tests/team-roles.test.js; scenario 15 |
| A team operator gives itself more than the owner delegated | Every operator request is checked against the ceiling the owner set, and only the owner can change a member or a ceiling | tests/team-roles.test.js; scenario 16 |
| An operator key presented as the owner | Member proofs are a separate JWS type that names the member id and verifies only against that member row of that session | tests/team-roles.test.js "a member proof is not an owner proof" |
| Stolen or replayed owner request | Owner proof is signed per request, bound to method, URL and body, expires in 60 s and is single use | protocol.test.js "owner proof cannot be replayed or moved" |
| Revoked credential | Service asks the issuer on every request, with no cache. If the issuer is unreachable the request is denied | scenarios 10 and 11; protocol.test.js "fails closed" |
| Approval widened after the fact | Owner can only narrow scopes; claim requires the agent's own key | protocol.test.js |
| Algorithm confusion | Only EdDSA and typed JWS accepted | security.test.js "alg=none and HS256" |
| Prompt injection in a document | Service text is data. A scripted naive agent obeys the injected line and is still denied | scenario 13; protocol.test.js |
| Cross-site calls to the services | CORS allows only the AgentPassport origin; the signature does not rely on cookies | protocol.test.js "CORS" |
| Audit tampering | Per-source hash chain. An edited exported copy fails verification | protocol.test.js; e2e "edited copy detected" |
| SSRF through manifest or JWKS fetch (SDK) | HTTPS only, no private or local hosts, no redirects, size and time limits | security.test.js "SSRF guard" |
| XSS through manifest or agent text | DOM built with `textContent`; CSP forbids inline script | e2e hostile manifest check |
| Issuer private key leak | Held as an encrypted Cloudflare secret; only the public JWK is committed or served; the key-generation script writes the private key to a 0600 file and never prints it | protocol.test.js "private key never served" |

## Known gaps and limits
- Rate limiting is per isolate and best effort. It slows one client on one isolate and is not a guarantee. Cloudflare free-tier limits also apply, and past them the Functions and D1 return errors until the daily reset.
- The audit chain is tamper-evident, not tamper-proof. Whoever controls the database can rewrite rows and recompute hashes before anyone exports them.
- The owner session is trust-on-first-use. Anyone can create a session id. A session only authorizes actions for credentials it issued.
- Demo agents run in your tab. A browser extension with page access could use their keys while the page is open.
- Owner and agent keys are non-extractable and stay in IndexedDB until the site data is cleared. There is no key backup or recovery.
- Scenario 3 tests an expired request. Credential expiry is covered by the unit test, because the shortest credential lifetime is 5 s plus 30 s tolerance.
- Scenarios 8 and 9 use a scripted owner decision with the playground's own owner key. Real human approval is the Approvals section.
- DNS rebinding cannot be checked from a browser. The SDK's SSRF guard checks the URL as written.
- Not independently audited. No penetration test was run.

## Additions after the real-agent integration (2026-12-02)
- Shared storage trust boundary: the issuer and both partner services use the same Cloudflare D1 database in this deployment (three Pages projects, one account). The services verify credentials on their own origin and do not trust the issuer's page, but a compromise of the Cloudflare account or the D1 database defeats the audit and revocation records of all three. This is a demo convenience, not an independent-operator setup.
- Audit chain scope: each row hashes service, sequence, time, event and the previous hash. Anyone with write access to D1 can rewrite the whole chain consistently. It detects edits to a copy and partial edits, not a full rewrite by the storage owner. Called tamper-evident only.
- Publisher-funded model router (`/api/llm/v1`): the page's assistant runs with no key, and the issuer adds the project's model key on the server. The key is an environment secret (`OTARI_API_KEY`), never in the page or the repo, and never returned. The endpoint refuses a POST whose Origin is another site, counts every call in D1 (`llm_usage`), and past the daily cap (`LLM_DAILY_CAP`, default 300) answers 200 with a chat message asking the visitor to use their own key. A visitor's own key never reaches this endpoint: the runtime switches to `llm_router.byok_router` when one is set. Each call logs one JSON line with time, size, status and reason, never the key or the prompt.
- Hosted AI agent: a hosted agent calls a real language model with a server-side key. The key lives in an environment secret, never in the repo or logs. The agent key pair and its state are stored in D1. A D1 reader could use that agent identity. Daily cap: 60 model calls per UTC day, then the endpoint refuses. A Cloudflare or model-provider outage returns an error and is retried only for the model call, never for service operations such as booking, approval or revocation.
- Single-use: a credential is scoped to a capability and scope, for example trip.book on T-1. It is reusable until it expires or is revoked. One-time `jti` applies to each signed request, not to the credential. The product does not claim single-use credentials.
- Not tested: a second independent operator, a hostile network path, or a manual screen-reader review. Firefox: page load and layout only, interactions were tested in Chrome.

## Hardening pass (2026-12-21)

Four holes found by reading the code rather than the docs, each closed with a test in `tests/hardening.test.js`:

| Hole | Fix | Test |
|---|---|---|
| `GET /api/audit` on the issuer was public: it listed every agent, the capability and scope each was granted, every approval id and every revocation | the owner's signature is required (`site/sdk/issuer.js`, `owner()`); the page signs the read (`site/sdk/client.js`) | "the issuer audit log needs an owner proof" |
| `GET /api/approvals/:id` returned any approval's status to anyone | owner proof plus the row's own session; another session gets 404, not 403, so the id is not confirmed | "an approval's status is visible only to the session that made it" |
| An owner session could issue a credential under another session's agent id, because the subject was a free string with no key binding | `agents` table: one id, one key thumbprint, one session. Another session gets 409 `agent_id_taken`; the owning session may still rotate its key | "an agent id is bound to one key and one owner session" |
| `hosted_runs.agent_private_jwk` stored the agent's private key as plaintext JWK JSON in D1 | sealed with AES-GCM under a key derived from a server secret (`site/sdk/hosted.js`, `sealJwk` / `openJwk`); a legacy plaintext row is read once and re-sealed on the next write | "hosted agent private keys are sealed at rest and still usable" |

### Second pass: the services' own audit log

The two partner services had the same hole on their own origin: `GET /api/audit` returned decision, reason, capability, scope and agent id to anyone.

- `GET /api/audit` on travel and documents now requires an owner proof, verified against the shared `sessions` table (`site/sdk/service.js`, `owner()`). A deployment whose service has its own database fails closed: no session row, no read. Test: "a service's audit log needs an owner proof".
- New public `GET /api/chain` answers only `length`, `first`, `last`, `valid` and a timestamp: the whole chain re-checked row by row, with no agent, capability, scope, decision or request id in the response. Tests: "the public chain proof shows integrity without identity" and "the public chain proof turns invalid when a row is edited".

### Third pass (2026-12-23): authenticated is not scoped, and a claim could burn an approval

Two defects reported by a reader of the repository, both reproduced against the same code before the fix:

| Hole | Fix | Test |
|---|---|---|
| `GET /api/audit` checked that the caller held an owner key, then read `WHERE service = ?`: any registered session, and therefore any stranger who registered one, read every owner's events (agent ids, capabilities, scopes, approval ids, credential ids) | the `audit` table carries the owning `session`, every issuer and service write records it, and `readAudit` filters by it and fails closed without one. `prev` links each row to the last row of the same session, so one owner's slice is a chain they can export and verify alone; `GET /api/chain` verifies every chain and reports how many there are | "one owner's audit read does not return another owner's events", "a partner service's audit read is scoped to the credential's owner session", "a session registered with no owner gate still reads no other owner's events" |
| `POST /api/credentials/claim` set the approval to `claimed` before issuing, so a failed issuance or a lost response burned the approval and a retry got 409; nothing returned the credential afterwards | the claim takes a lease (`claiming`), issues, and only then marks `claimed` with the credential on the row; a failed issuance goes back to `approved` and answers 503, and a repeated claim returns the same credential instead of 409. A stale lease is retried after two minutes; revoking clears the stored credential | "a claim whose issuance fails gives the approval back, and a retry issues", "a claim that died mid-flight is taken over once its lease runs out" |

Two related points, recorded rather than fixed:

- Session registration is still open on the demo deployment, because a visitor has to be able to try the site. `OWNER_SESSION_SECRET` gates it when set. With the audit read scoped, an open session reads no other owner's events; it can still spend the shared model-call cap, which is the reason the gate exists.
- Service audit rows for a request whose credential does not verify (forged signature, unparsable token) have no owner and are recorded with `session` empty. They stay in the chain and the public proof counts them, but no owner sees them.
- The stored credential on an approval row is a copy at rest for at most its TTL (900 s), and it is cleared when the credential is revoked.
- The partner pages show that proof (valid or broken, number of decisions, first and last hash) instead of the per-decision table, and the assistant text no longer promises audit entries.

This does not make the log public again: it publishes that the log is intact, not what is in it. A reader can still export the last hash and compare it later.
