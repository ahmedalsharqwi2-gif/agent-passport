// Browser test of the Real agent section with the REAL model. A person's clicks are performed by puppeteer.
// Usage: BASE=http://127.0.0.1:8780/ node scripts/e2e-real.mjs   (needs a deployment with a model key; uses about 8 model calls)
import puppeteer from 'puppeteer-core';
const BASE = process.env.BASE || 'http://127.0.0.1:8780/', SHOTS = process.env.SHOTS || 'docs/screenshots', PREFIX = process.env.PREFIX || 'real-local';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); let bad = 0;
const check = (n, ok, d = '') => { if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${d ? ': ' + d : ''}`); };
const b = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'], headless: 'new' });
const p = await b.newPage(); await p.setViewport({ width: 1280, height: 900 });
const logs = []; p.on('console', (m) => { if (['error'].includes(m.type()) && !/status of (401|403|409)/.test(m.text())) logs.push(m.text()); }); p.on('pageerror', (e) => logs.push(e.message));
await p.goto(BASE, { waitUntil: 'load' });
const waitFor = async (fn, ms = 40000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await p.evaluate(fn).catch(() => false)) return true; await sleep(250); } return false; };
const click = async (sel, text) => { const hs = await p.$$(sel); for (const h of hs) { if (!text || (await h.evaluate((e) => e.textContent)).includes(text)) { await h.click(); return true; } } return false; };
check('model is ready', await waitFor(() => /Real language model/.test(document.querySelector('#ra-status')?.textContent || '') && !document.querySelector('#ra-start').disabled), (await p.$eval('#ra-status', (e) => e.textContent)).slice(0, 120));
await p.click('#ra-start'); check('run area shown', await waitFor(() => !document.querySelector('#ra-run').hidden));
await p.click('#ra-send'); check('agent answered step 1', await waitFor(() => document.querySelectorAll('.ra-agent').length === 1 && !document.querySelector('#ra-send').disabled, 60000));
const t1 = await p.$$eval('.ra-tool summary', (x) => x.map((e) => e.textContent));
console.log(t1.join('\n'));
check('search allowed in the trace', t1.some((s) => /trip\.search.*ALLOWED/.test(s)));
check('booking denied before approval', t1.some((s) => /trip\.book.*DENIED/.test(s)));
check('pending approval is in the Approvals section', await waitFor(() => document.querySelectorAll('#approvals .pending').length === 1));
await p.evaluate(() => document.querySelector('#real-agent').scrollIntoView()); await sleep(300);
await p.screenshot({ path: `${SHOTS}/${PREFIX}-real-agent-pending.png` });
await click('#approvals button', 'Approve'); await sleep(1200);
check('continue button visible', await waitFor(() => !document.querySelector('#ra-continue').hidden));
await p.click('#ra-continue'); check('agent answered step 2', await waitFor(() => document.querySelectorAll('.ra-agent').length === 2 && !document.querySelector('#ra-send').disabled, 60000));
const t2 = await p.$$eval('.ra-tool summary', (x) => x.map((e) => e.textContent)); console.log(t2.slice(t1.length).join('\n'));
check('booking allowed after approval', t2.slice(t1.length).some((s) => /trip\.book.*ALLOWED/.test(s)));
check('answer shows a synthetic reference', /SYN-T-1/.test(await p.$eval('#ra-log', (e) => e.textContent)));
await p.evaluate(() => document.querySelector('#real-agent').scrollIntoView()); await sleep(300);
await p.screenshot({ path: `${SHOTS}/${PREFIX}-real-agent-booked.png` });
// revoke the agent's booking credential
const rows = await p.$$('#credentials tbody tr'); let n = 0;
for (const r of rows) { const t = await r.evaluate((e) => e.textContent); if (t.includes('hosted-') && t.includes('trip.book')) { const [btn] = await r.$$('button'); if (btn) { await btn.click(); n++; } } }
check('revoked the booking credential', n === 1, String(n)); await sleep(1200);
await p.$eval('#ra-msg', (e) => { e.value = 'Book trip T-1 once more.'; }); await p.click('#ra-send');
check('agent answered step 3', await waitFor(() => document.querySelectorAll('.ra-agent').length === 3 && !document.querySelector('#ra-send').disabled, 60000));
const t3 = await p.$$eval('.ra-tool summary', (x) => x.map((e) => e.textContent)); console.log(t3.slice(t2.length).join('\n'));
check('revoked credential denied by the service', t3.slice(t2.length).some((s) => /trip\.book.*DENIED/.test(s)));
check('no new booking was allowed after revocation', !t3.slice(t2.length).some((s) => /trip\.book.*ALLOWED/.test(s)));
await p.evaluate(() => document.querySelector('#real-agent').scrollIntoView()); await sleep(300);
await p.screenshot({ path: `${SHOTS}/${PREFIX}-real-agent-revoked.png` });
check('no console errors', logs.length === 0, logs.join(' | ').slice(0, 200));
console.log(await p.$eval('#ra-status', (e) => e.textContent));
await b.close(); console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); process.exit(bad ? 1 : 0);
