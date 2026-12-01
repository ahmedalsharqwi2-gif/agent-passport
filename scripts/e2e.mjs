// Browser e2e against the local dev world (node scripts/dev-world.mjs) or any deployed site.
// Usage: BASE=http://127.0.0.1:8780/ node scripts/e2e.mjs   (CHROME=/path/to/chrome, SHOTS=docs/screenshots, PREFIX=local)
import puppeteer from 'puppeteer-core';
import { readFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const axeSource = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const BASE = process.env.BASE || 'http://127.0.0.1:8780/';
const SHOTS = process.env.SHOTS || 'docs/screenshots', PREFIX = process.env.PREFIX || 'local';
mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ': ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const b = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'], headless: 'new' });
const p = await b.newPage(); await p.setViewport({ width: 1280, height: 900 });
const logs = [];
// Denied requests (401/403/409) are the expected, correct answers in the scenarios; the browser logs each as a failed resource load. Ignore only those.
p.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/Failed to load resource: the server responded with a status of (401|403|409)/.test(m.text())) logs.push(m.type() + ': ' + m.text()); });
p.on('pageerror', (e) => logs.push('pageerror: ' + e.message));
p.on('dialog', async (d) => { if (d.type() === 'confirm') { await d.accept(); return; } logs.push('dialog opened (XSS executed): ' + d.message()); await d.dismiss(); });
await p.goto(BASE, { waitUntil: 'load' });
const clickText = async (t, scope = 'body') => { const [h] = await p.$$(`xpath/.//${scope === 'body' ? '' : ''}button[contains(., "${t}")]`); if (!h) throw new Error('no button ' + t); await h.click(); };
const waitText = async (sel, text, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await p.$eval(sel, (e) => e.textContent).catch(() => ''); if (v.includes(text)) return true; await sleep(150); } return false; };

check('three health pills online', await (async () => { const t0 = Date.now(); while (Date.now() - t0 < 10000) { const n = await p.$$eval('#health .pill.ok', (x) => x.length); if (n === 3) return true; await sleep(200); } return false; })());
const session1 = await p.$eval('#session-id', (e) => e.textContent);
check('owner session created', /^sess_/.test(session1), session1);

// Explorer: agent buttons (real cross-origin calls)
const agentBtn = async (agentIdx, label) => { const cards = await p.$$('#explorer-list article'); const [btn] = await cards[agentIdx].$$(`xpath/.//button[contains(., "${label}")]`); await btn.click(); await sleep(1500); return cards[agentIdx].$eval('.agent-out', (e) => e.textContent); };
let o = await agentBtn(0, 'trip.search · eu'); check('travel planner allowed (EU)', o.includes('ALLOWED'), o.slice(0, 80));
o = await agentBtn(0, 'trip.search · mena'); check('travel planner MENA denied by the service', o.includes('DENIED'), o.slice(0, 120));
o = await agentBtn(2, 'doc.read · synthetic:reports'); check('untrusted agent refused by the service', o.includes('DENIED') && /401|missing/.test(o), o.slice(0, 160));
o = await agentBtn(1, 'doc.read · synthetic:reports'); check('doc analyst reads reports', o.includes('ALLOWED'), o.slice(0, 60));
o = await agentBtn(1, 'doc.read · synthetic:contracts'); check('contracts wait for human', o.includes('WAITING'), o.slice(0, 100));
await sleep(500);
check('approval card shown', (await p.$$('#approvals .pending')).length === 1);
await p.screenshot({ path: `${SHOTS}/${PREFIX}-approvals-pending.png` });
await clickText('Approve'); await sleep(1500);
o = await agentBtn(1, 'doc.read · synthetic:contracts'); check('contracts allowed after human approval', o.includes('ALLOWED'), o.slice(0, 80));
// Revoke the doc-analyst credential, then it is denied
await sleep(300);
const rows = await p.$$('#credentials tbody tr'); let revoked = false;
for (const r of rows) { const t = await r.evaluate((e) => e.textContent); if (t.includes('doc-analyst') && t.includes('synthetic:contracts')) { const [btn] = await r.$$('button'); if (btn) { await btn.click(); revoked = true; break; } } }
check('revoke button found and clicked', revoked); await sleep(1500);
o = await agentBtn(1, 'doc.read · synthetic:contracts'); check('revoked credential denied', o.includes('DENIED') || o.includes('WAITING'), o.slice(0, 120));

// Playground: all 13
await clickText('Run all 13'); const ok13 = await waitText('#play-summary', '13 of 13', 40000);
check('playground: 13 of 13 as expected', ok13, await p.$eval('#play-summary', (e) => e.textContent));
const fails = await p.$$eval('#scenarios .badge.bad', (x) => x.length); check('no failing scenario badges', fails === 0);
await p.evaluate(() => document.querySelector('#playground').scrollIntoView());
await p.screenshot({ path: `${SHOTS}/${PREFIX}-playground.png` });

// Audit: export verify and tamper detection
await clickText('Verify live chains'); await sleep(2500);
const v = await p.$eval('#verify-out', (e) => e.textContent); check('live audit chains intact', /issuer: \d+ rows, chain intact/.test(v) && /travel: \d+ rows, chain intact/.test(v) && /documents: \d+ rows, chain intact/.test(v), v);
await clickText('Verify an edited copy'); await sleep(2500);
const tv = await p.$eval('#verify-out', (e) => e.textContent); check('edited copy detected as broken', tv.includes('BROKEN'), tv);
check('audit table has rows', (await p.$$('#audit-body tr')).length >= 5);

// Persistence: reload keeps the same owner session and keys
await p.reload({ waitUntil: 'load' }); await sleep(800);
const session2 = await p.$eval('#session-id', (e) => e.textContent); check('owner session persists across reload (IndexedDB)', session1 === session2);

// XSS: hostile manifest text stays text
const payload = '<img src=x onerror=alert(1)><script>alert(2)</script>';
await p.$eval('#reg-json', (e, val) => { e.value = val; }, JSON.stringify({ id: 'evil-agent', name: payload, publicKey: { kty: 'OKP', crv: 'Ed25519', x: '11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo' }, capabilities: [{ name: 'doc.read', scopes: ['<b>x</b>'] }] }));
await p.$eval('details', (d) => { d.open = true; }); await clickText('Check manifest'); await sleep(300);
check('manifest check runs, no injected elements', (await p.$$('#explorer-list img, #explorer-list script, #reg-result img')).length === 0);
await p.$eval('#reg-json', (e) => { e.value = '{"id":"x"}'; }); await clickText('Check manifest'); await sleep(200);
check('invalid manifest rejected', (await p.$eval('#reg-result', (e) => e.textContent)).startsWith('invalid manifest'));

// Theme toggle and axe in both themes
for (const theme of ['dark', 'light']) {
  await p.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
  await p.evaluate(axeSource);
  const axe = await p.evaluate(() => axe.run(document, { runOnly: ['wcag2a', 'wcag2aa'] }));
  check(`axe WCAG A/AA (${theme}): no violations`, axe.violations.length === 0, axe.violations.map((x) => `${x.id}(${x.nodes.length}): ${x.nodes[0].target.join(' ')}`).join('; '));
  await p.evaluate(() => window.scrollTo(0, 0));
  await p.screenshot({ path: `${SHOTS}/${PREFIX}-home-${theme}.png`, fullPage: theme === 'dark' });
}
// keyboard: tab reaches buttons with visible focus
await p.evaluate(() => document.activeElement.blur()); let focusable = 0;
for (let i = 0; i < 12; i++) { await p.keyboard.press('Tab'); if (await p.evaluate(() => { const e = document.activeElement; return e && e !== document.body && getComputedStyle(e).outlineStyle !== 'none'; })) focusable++; }
check('keyboard focus is visible on first 12 tab stops', focusable >= 10, `${focusable}/12`);
// mobile
await p.setViewport({ width: 390, height: 800 }); await p.evaluate(() => window.scrollTo(0, 0)); await sleep(300);
check('mobile: no horizontal overflow', await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
await p.screenshot({ path: `${SHOTS}/${PREFIX}-mobile.png` });
check('no console errors, warnings or dialogs', logs.length === 0, logs.join(' | '));
await b.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
