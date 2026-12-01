# AgentPassport

Open-source trust and authorization layer for AI agents, built as an open agentic website for the Open Agentic Web Challenge. It runs entirely in the browser on static hosting. No server code.

Status: working local build, not deployed. See docs/COMPLETION_MATRIX.md for what is and is not done.

## What exists
- `site/sdk/index.js`: issue, verify, authorize, consent, revoke, audit, SSRF guard. Crypto only via `jose`.
- `site/demo.js`: three real in-tab agents with Ed25519 keys and synthetic data.
- `site/`: landing page, agent explorer, playground, approvals dashboard, audit log, optional BYOK assistant (runtime copied from the spec repo).
- `site/agent-manifest.json`, `site/passport.hocon` (source) and `site/passport.network.json` (built).

## Run
```
npm install
npm test                      # SDK and demo unit tests (security tests)
node /path/to/agentic-web/skills/agentify-website/scripts/serve_site.mjs site --port 8765
node scripts/e2e.mjs          # browser e2e against http://localhost:8765 (needs Chrome)
```

## Honest limits
- The three agents and the gateway share one tab. This is a same-origin simulation, not three hosts.
- Nothing is persisted. Replay cache, revocations and audit live in the tab.
- Audit log is tamper-evident locally, not tamper-proof.
- GitHub Pages cannot set response headers (CSP for the sandbox worker, CORS for public files). The page CSP is a meta tag. `site/_headers` is for hosts that support it.

Docs: docs/COMPETITION_COMPLIANCE.md, docs/ARCHITECTURE.md. Started 2026-12-01. License: Apache-2.0.
