# Second agent: passport_approver (prepared, not deployed)

Target: a new branch, NOT dev/v2. Nothing is published until Ahmed says so.

## What changes
File: `site/passport.network.json` (the published network file).

1. New agent `passport_approver` appended to `tools`: it reads a pending access request and recommends
   approve or deny with one reason. It can never approve, deny, issue or revoke; the visitor does that in
   the Approvals section. `tools: []`, so it adds no new capability and no partner call.
2. Reachable from the front agent: `passport_guide.tools` gains `"passport_approver"`. Without that line
   the check reports `WARN N5: passport_approver never runs`.

## Local check (files)
`node conformance/check_site.mjs http://127.0.0.1:8124/ --files-only` against a local mirror of the live site:
- PASS N5 network.agents: "2 agents: passport_guide, passport_approver"
- PASS N8 network.references: "1 agent call, 2 partner networks"
- every other file check PASS (M1-M5, L1, N1-N4, N6-N12, F1, R1)

## What the local check cannot cover
The page check (P1-P6) needs the site's model router `/api/llm/v1`, a Cloudflare Pages Function that does
not exist on a static mirror, so the page sends no model request locally. It must run on a Pages preview
deployment of the branch.

## Deploy steps (whoever holds the credentials)
1. Branch from dev/v2, apply `passport.network.json`, commit.
2. Let Pages build a preview, run `node conformance/check_site.mjs <preview-url>/`, expect P1-P6 PASS too.
3. Merge to the live branch only on Ahmed's word.
