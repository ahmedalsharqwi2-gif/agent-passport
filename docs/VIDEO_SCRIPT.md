# Demo video script (target 1:45, hard limit under 2:00)

Rules (official, section 4): under 2 minutes, shows the Project running in a web browser, includes the Entrant explaining it, public on YouTube, no third-party trademarks or copyrighted music. The rules do not say the Entrant must be on camera. Ahmed's voice over a screen recording is the plan. No music.

Record the live deployed site. Do not show real API keys. Do not record until the site is deployed and the e2e checks pass against the live URL.

| Time | Screen | Narration (Ahmed, English) |
|---|---|---|
| 0:00 to 0:12 | Landing hero | "AI agents are starting to call each other. But how does one agent know another is allowed to ask? AgentPassport is an open-source trust layer for that. It runs fully in your browser." |
| 0:12 to 0:25 | How it works list, then Agent explorer | "Each agent publishes a manifest with a public key and what it says it can do. An issuer gives it a short-lived, signed credential for named scopes." |
| 0:25 to 0:40 | Playground: Travel planner EU | "Here the travel planner signs a request for EU trips. The policy engine checks signature, audience, expiry, revocation and scope. Allowed." |
| 0:40 to 0:55 | Playground: MENA, then Untrusted agent | "Same agent, wider scope: denied. This untrusted agent asks for documents with no matching credential: denied. The default is no." |
| 0:55 to 1:15 | Document analyst, then Approvals: Approve, run again | "Reading documents needs a human. The request waits. I approve it, and now it goes through." |
| 1:15 to 1:30 | Playground: Replay, then Revoke doc-analyst and run | "Replaying a signed request is rejected. I revoke the analyst's credential, and the next request fails." |
| 1:30 to 1:40 | Audit log | "Every decision is in a hash-chained audit log." |
| 1:40 to 1:52 | Assistant section | "You can also bring your own model key and ask the assistant to run requests. It can ask, but it cannot approve. The policy engine always decides." |

Check before recording: total runtime under 2:00 on the final cut, English only, audio clear, and the on-screen text matches the live site.
