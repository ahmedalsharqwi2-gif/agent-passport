# Competition compliance: Open Agentic Web Challenge

Sources (read 2026-12-01):
- Official rules: https://cognizant-agenticweb.devpost.com/rules
- Spec repo: https://github.com/cognizant-ai-labs/agentic-web (README, `docs/worldwide_agentic_web_mvp_spec.md`, MVP Profile 0.3, 18 Nov 2026)

The spec repo says it changes often. Re-pull it and re-read the rules before submitting.
Status column: status as of 2026-12-02 02:55 Cairo, production c95c7f81 (content of 763f8ec). Nothing is claimed as done unless marked DONE with evidence.

## Dates
| Item | Value |
|---|---|
| Submission period | Wed 11 Nov 2026 8:00 pm PT to Mon 11 Jan 2027 8:00 am PT |
| Official deadline in Cairo | Mon 11 Jan 2027 18:00 (EET) |
| Internal target | Fri 8 Jan 2027 |
| Judging | 11 Jan 10:00 am PT to 18 Jan 5:00 pm PT |
| Winners | about 19 Jan 2027 |
Changes are not allowed after the submission period ends. The Project must stay free and unrestricted for judges until judging ends.

## Stage One is pass/fail: "conforming open agentic website"
Rules section 6 says Stage One decides pass/fail on whether the Project is a conforming open agentic website. MCP or A2A alone does not satisfy this. The site must be a public website with all of these:

| # | Requirement (rules section 4, spec README "What") | Plan | Status |
|---|---|---|---|
| S1 | Public URL to the open agentic website | GitHub Pages (free) | DONE live (compliance 18/18) |
| S2 | Publicly accessible conforming `.json` describing an agent network and its capabilities | `agent-manifest.json` plus resolved network JSON, Neuro SAN data model (spec section 2) | DONE live (compliance 18/18) |
| S3 | A `runtime` file that runs the agent network in the browser | Copy the reference runtime from `skills/agentify-website/runtime/` into `runtime/` unchanged, as the spec's agentify steps say | DONE live (compliance 18/18) |
| S4 | Interface for users or agents to interact with the network | Playground and approval dashboard | DONE live (compliance 18/18) |
| S5 | Interface to configure LLM and keys (spec lists it under "What"; the rules list it as optional) | BYOK settings panel, keys kept in the browser only | DONE live (compliance 18/18) |
| S6 | Network can interact with the website, optionally other agentic sites, and/or be called by them | Site actions on the AgentPassport page; peer links by URL | DONE live (compliance 18/18) |

Spec principles that shape the design:
- Agent networks are JSON configuration, not code.
- They execute in the browser with no server-side code. The host must not pay for LLM calls.
- Users choose LLM provider and key.
- Private context (`sly_data`) is deny-by-default across site boundaries.
- Runtime must fail closed on unavailable capabilities and must not bypass CORS or browser security.
- Spec says no central registry is required. Persistence and background work are out of scope for the browser runtime (tab-scoped).

Design consequence as built: the agent networks and the assistant run in the visitor's browser with the visitor's own key, as the spec requires. AgentPassport adds server-side pieces the spec does not require: an issuer API, per-service verifiers on their own origins, and a hosted demo agent that uses a server-side model key under a 60-calls-per-day cap. These are additions, stated plainly in the README and threat model.

## Submission requirements (rules section 4)
| # | Requirement | Status |
|---|---|---|
| R1 | Devpost registration | DONE (registered as alsharqwi333, solo, per Ahmed's report 22:25 on 30 Nov) |
| R2 | Public URL of the site | DONE live (compliance 18/18) |
| R3 | Text description of features and functionality | DONE live (compliance 18/18) |
| R4 | Demo video under 2 minutes, public on YouTube, shows the Project running in a browser, includes the Entrant explaining it, no third-party trademarks or copyrighted music | PARTIAL: 112.9 s renders exist (docs/video). Final must carry Ahmed's own voice (overview page says the entrant explains the project, not AI generated). Not uploaded |
| R5 | One or more screenshots of the website | DONE live (compliance 18/18) |
| R6 | Everything in English (or an English translation) | DONE live (compliance 18/18) |
| R7 | Free, unrestricted access for judges until judging ends | DONE live (compliance 18/18) |
| R8 | Optional: describe and link extra tools shared with the community (counts under Potential Impact) | NOT DONE: the SDK is not published to a registry |

## Project requirements
| Rule | How AgentPassport meets it |
|---|---|
| Publicly accessible, runs consistently in a current browser, works as shown in the video | Tested in current Chrome (full e2e). Firefox: page load and mobile layout only. Video footage is real runs; speed-ups are tagged on screen. |
| New or significantly updated after 11 Nov 2026 | New repo `agent-passport`. Note first-commit date in the README. |
| Third-party SDKs and APIs used only as licensed | Maintained crypto library (for example `jose`, MIT) with licenses listed in `THIRD_PARTY.md`. No hand-rolled crypto. |
| Original work, solely owned, no IP violations | Own code under an open-source licence. Do not use sponsor logos or trademarks in the video. |
| No financial or preferential support from Sponsor or Administrator | Otari credits are given to all registrants. Ahmed should confirm they do not count as "preferential"; the rules do not address them. They are optional and not needed. |
| No purchase necessary | Free infrastructure only. No spending. |

## Eligibility checks for Ahmed (not for the agent to decide)
- Age of majority where he lives: Ahmed is 39.
- Residence is not in a prohibited country (Brazil, Quebec, Russia, Crimea, Cuba, Iran, North Korea, or other OFAC-sanctioned places). Ahmed's residence is Cairo per profile. Egypt is not on the rules' named list; Ahmed should confirm himself.
- Not an employee, family member or household member of Cognizant, the partners or Devpost, and not a Judge or a Judge's report.
- Prize needs identity verification and a winner affidavit and tax forms (W-8BEN for non-US residents) within 10 business days.

## Judging criteria (Stage Two, equal weight)
1. Technological Implementation: how well it is built and how well it uses the open agentic web spec.
2. Design: a complete, coherent product, not a proof of concept.
3. Potential Impact: a specific problem and audience, plus shared tools or services.
4. Quality of the Idea: creative, non-obvious use of an open agentic website.
Ties break by criteria in that order.

## Honesty rules for our materials
- No fabricated test results, benchmarks or security claims. Claim only what a test in the repo proves.
- The video shows the real running site.
- State limits: tab-scoped runtime, browser-held keys, demo agents are local simulations of identities unless they are really served from separate origins.

## Open questions
1. Reference runtime location and licence: confirm the exact path and Apache-2.0 terms in the spec repo before copying.
2. Whether the rules' "interface to configure LLMs and keys" is optional (rules) or required (spec README). Build it either way.
3. Cross-site actions: spec says transport is outside the minimum profile. Plan real cross-origin demo only if CORS-enabled static hosts allow it; otherwise label it as same-origin simulation.

## Upstream specification version (recorded 2026-12-01)
- Repo: https://github.com/cognizant-ai-labs/agentic-web, `main` at commit f8a47134ed2ad99158bd6e0f0b864e541b8f709e (2026-12-01 08:49 PST). Re-checked at 20:34 Cairo: still the same commit.
- Spec document: `docs/worldwide_agentic_web_mvp_spec.md`, MVP Profile 0.3, 18 Nov 2026.
- Rules say the Project must conform to the spec "as of the start of the Submission Period" (11 Nov 2026). The repo says it changes often. We follow the latest `main` and the official `agentify-website` tooling, and re-check before submission.
- `site/runtime/` is byte-identical to that commit's `skills/agentify-website/runtime/` (diff -rq clean).
- Production check: docs/compliance/report.md (18/18 on each of the three live origins, 2026-12-02 02:54 Cairo, with SPEC_DIR set; without the spec directory the script runs 16 checks).
