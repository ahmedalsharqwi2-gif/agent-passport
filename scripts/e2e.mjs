/* global document, axe */
// Browser e2e against a locally served site (default http://localhost:8765).
// Usage: node scripts/e2e.mjs   (CHROME=/path/to/chrome, BASE=http://host:port/)
import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const axeSource = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const BASE = process.env.BASE || 'http://localhost:8765/';
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ': ' + detail : ''}`); };

const b = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'], headless: 'new' });
const p = await b.newPage(); await p.setViewport({ width: 1200, height: 900 });
const logs = [];
p.on('console', (m) => { if (['error', 'warning'].includes(m.type())) logs.push(m.type() + ': ' + m.text()); });
p.on('pageerror', (e) => logs.push('pageerror: ' + e.message));
p.on('dialog', async (d) => { logs.push('dialog opened (XSS executed): ' + d.message()); await d.dismiss(); });
await p.goto(BASE, { waitUntil: 'networkidle0' });
const click = async (t) => { const [h] = await p.$$(`xpath/.//button[contains(., "${t}")]`); if (!h) throw new Error('no button ' + t); await h.click(); await new Promise((r) => setTimeout(r, 400)); };
const out = () => p.$eval('#play-output', (e) => e.textContent);

await click('Travel planner searches EU'); check('permitted request allowed', (await out()).includes('"allowed": true'));
await click('Travel planner asks for MENA'); check('scope escalation denied', (await out()).includes('scope not granted'));
await click('Document analyst reads'); check('consent required', (await out()).includes('human consent required'));
await click('Untrusted agent asks'); check('untrusted agent denied', (await out()).includes('capability not granted'));
await click('Replay the last'); check('replay denied', (await out()).includes('"reason": "replay"'));
await click('Approve'); await click('Document analyst reads'); check('approved request allowed', (await out()).includes('"allowed": true'));
await click('Revoke doc-analyst'); await click('Document analyst reads'); check('revoked credential denied', (await out()).includes('credential revoked'));
check('audit rows recorded', (await p.$$eval('#audit-body tr', (r) => r.length)) >= 10);

// XSS: hostile manifest text must render as text and run nothing.
const payload = '<img src=x onerror=alert(1)><script>alert(2)</script>';
const manifest = JSON.stringify({ id: 'evil-agent', name: payload, publicKey: { kty: 'OKP', crv: 'Ed25519', x: '11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo' }, capabilities: [{ name: 'doc.read', scopes: ['<b>x</b>'] }] });
await p.$eval('#reg-json', (e, v) => { e.value = v; }, manifest);
await click('Register manifest'); await new Promise((r) => setTimeout(r, 600));
const injected = await p.$$eval('#explorer-list img, #explorer-list script, #explorer-list b', (n) => n.length);
const shown = await p.$$eval('#explorer-list .external h3', (n) => n.map((x) => x.textContent).join('|'));
check('XSS payload shown as text, no elements created', injected === 0 && shown.includes('<img'), `elements=${injected}`);
await p.$eval('#reg-json', (e) => { e.value = '{"id":"x"}'; });
await click('Register manifest');
check('invalid manifest rejected', (await p.$eval('#reg-result', (e) => e.textContent)).startsWith('Rejected'));

// Accessibility (axe-core, WCAG 2 A/AA rules)
await p.evaluate(axeSource);
const axe = await p.evaluate(() => axe.run(document, { runOnly: ['wcag2a', 'wcag2aa'] }));
const bad = axe.violations.map((v) => `${v.id}(${v.nodes.length}): ${v.nodes[0].target.join(' ')}`);
check('axe WCAG A/AA: no violations', axe.violations.length === 0, bad.join('; '));

check('no console errors, warnings or dialogs', logs.length === 0, logs.join(' | '));
await p.screenshot({ path: 'docs/screenshots/local-run.png', fullPage: true });
await p.setViewport({ width: 390, height: 800 });
await p.screenshot({ path: 'docs/screenshots/local-mobile.png', fullPage: false });
await b.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
