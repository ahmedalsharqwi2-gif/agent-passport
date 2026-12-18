# /actions.json should 404, not return the page

Branch target: a new branch, not dev/v2 and not feat-second-agent.

## Why
`https://agent-passport-7aa.pages.dev/actions.json` and `/.well-known/actions.json` currently answer
**200 text/html** with the site's SPA page. The site declares its actions inline in
`agent-manifest.json` (`actions.agentTools`), and the organizers' conformance check accepts that
(`PASS N10 network.grounded`). So there is no actions file to serve, and a 200 with HTML is a soft 404
that reads as a broken link.

## Change
Add to `site/_redirects` (the published output folder):

```
/actions.json                /404.html  404
/.well-known/actions.json    /404.html  404
```

Plus a minimal `site/404.html` if the site does not already ship one.

## Verified locally
Served the rules through a static server that applies `_redirects`:
`curl -i /actions.json` → `HTTP/1.1 404`, `Content-Type: text/html`, body is the 404 page.

## After deploy
Re-check on the preview: `/actions.json` → 404, `/agent-manifest.json` → 200 JSON, and re-run
`node conformance/check_site.mjs <preview>/` expecting PASS unchanged.
