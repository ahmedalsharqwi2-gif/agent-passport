# Security

AgentPassport is a hackathon demo with synthetic data. It has not been independently audited.

## Report a problem
Open a GitHub issue at https://github.com/ahmedalsharqwi2-gif/agent-passport/issues. For anything sensitive, open an issue asking for a private contact and do not include details.

## Design rules
- Crypto only through the maintained `jose` library (Ed25519, JWS, JWK) and WebCrypto SHA-256. No hand-written primitives.
- Authorization is plain code on the service. A language model is never the final authority.
- Deny by default. A request must be in the credential and in the service catalog.
- No secret in the repo. The issuer private key is a Cloudflare encrypted secret. Only the public JWK is committed (`site/.well-known/jwks.json`).
- Agent and owner keys in the browser are non-extractable WebCrypto keys. The site stores no model credentials. The reference assistant runtime keeps the visitor's own key in browser storage as the open agentic web spec describes.

## What is and is not claimed
- Enforcement is on each service's origin. See docs/THREAT_MODEL.md for each control and the test that covers it.
- Rate limiting is best effort per isolate.
- The audit log is hash-chained and tamper-evident. It is not tamper-proof.
- See "Known gaps and limits" in docs/THREAT_MODEL.md.

## Run the checks
```
npm test          # security, protocol and 13-scenario tests (Node 22)
npm run lint
node scripts/dev-world.mjs &   # local issuer, travel and documents on :8780 :8781 :8782
node scripts/e2e.mjs           # browser e2e (needs Chrome)
npm audit
```
