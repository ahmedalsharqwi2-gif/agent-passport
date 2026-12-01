# Demo video script (target 1:50, window 1:45 to 1:55, hard limit under 2:00)

DECISION FOR AHMED (not decided yet): the official rules (section 4) say the video should include the Entrant explaining the Project. They do not say the Entrant must be on camera. Working plan: a screen recording with the narration below read as a voice-over, plus on-screen captions. Ahmed does not appear on camera and does not use video calls. If he does not want to use his own voice, captions only is the fallback, but then the "Entrant explaining" requirement rests on the text being his own words, so he should approve this text. Do not use a synthetic voice and present it as his.

Other rules: public on YouTube, shows the Project running in a browser, no third-party trademarks, no copyrighted music. No music at all.

Record the live production site only after: deploy, live e2e pass, and the numbers below match the live page. Do not show model keys. The video has not been recorded.

Narration is 225 words: about 1:36 of speech at 140 words per minute, with the rest of the 1:45 to 1:55 window taken by on-screen actions and short pauses. Time the final cut with a stopwatch. It must land between 1:45 and 1:55, and always under 2:00.

| Time | Screen | Narration |
|---|---|---|
| 0:00 to 0:12 | Hero, health pills all online | "AI agents now call other agents and services. But how does a service know the caller is allowed to ask? AgentPassport is an open-source trust layer for that." |
| 0:12 to 0:27 | How it works, "What is enforced where" table | "An agent holds its own key. An issuer signs a short credential for one service and named scopes. Every request is signed again. And the service itself checks it, on its own origin, not just the page." |
| 0:27 to 0:42 | Explorer: Travel planner trip.search eu, then mena | "Here the travel planner searches EU trips. This is a real call to a separate site, Passport Travel. Allowed. Now it asks for a scope it was not given. Denied, by the service." |
| 0:42 to 0:55 | Explorer: Untrusted agent | "The untrusted agent has no credential. Same result. The default is no." |
| 0:55 to 1:15 | Document analyst asks for contracts, Approvals card, Approve, run again | "Reading contracts is sensitive. The request waits for me. I approve it, and the credential now carries my approval. The service checks that claim before it answers." |
| 1:15 to 1:30 | Credentials table: Revoke, then run again | "I can revoke at any time. The next request fails, because the service asks the issuer on every call." |
| 1:30 to 1:42 | Playground: Run all 13, 13 of 13 | "The playground runs thirteen real scenarios: bad signature, expired, wrong recipient, replay, revocation, and a prompt injection hidden in a document. Each one is checked against the expected result." |
| 1:42 to 1:50 | Audit: Verify live chains, then Verify an edited copy | "Every decision goes in a hash-chained audit log. Edit one row, and verification fails. It is tamper-evident, not tamper-proof." |
| 1:50 to 1:55 | Assistant section | "You can bring your own model key and ask the assistant. It can ask. It cannot approve. The service always decides." |

Check before recording: only claims true on the live site that day, English only, audio clear, on-screen text matches the page.
