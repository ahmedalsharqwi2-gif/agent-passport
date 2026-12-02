// Records ONE continuous real run on the deployed site: real model, real human approval click, real revocation click.
import { startRec, sleep, scrollTo, waitFor, clickText } from './lib.mjs';
const BASE = process.env.BASE || 'https://agent-passport-7aa.pages.dev/', OUT = process.env.OUT || '/downloads/agentpassport-demo/recordings';
const r = await startRec({ base: BASE, outDir: '/tmp/v2-agent', live: true }); const { p } = r;
const call = (k, t, s) => p.evaluate((a, b, c) => window.__ov.call(a, b, c), k, t, s);
const ring = (sel, c) => p.evaluate((s, c2) => { window.__ov.unring(); const e = document.querySelector(s); if (e) window.__ov.ring(e, c2); }, sel, c);
const log = [];
await waitFor(p, () => document.querySelectorAll('#health .pill.ok').length === 3, 20000);
await waitFor(p, () => /Model:/.test(document.querySelector('#ra-status')?.textContent || '') && !document.querySelector('#ra-start').disabled, 20000);
await sleep(500); r.mark('s3');
await scrollTo(p, '#real-agent', 70); await sleep(1500);
await ring('#ra-start'); await sleep(700); await p.click('#ra-start'); await waitFor(p, () => !document.querySelector('#ra-run').hidden);
await p.$eval('#ra-msg', (e) => { e.value = 'Search EU trips first, then book trip T-1 for me. This is a synthetic demo.'; }); await sleep(800); await ring('#ra-send'); await sleep(900); await p.click('#ra-send'); await p.evaluate(() => window.__ov.unring());
const done1 = await waitFor(p, () => document.querySelectorAll('.ra-agent').length === 1 && !document.querySelector('#ra-send').disabled, 60000);
const tools = async () => p.$$eval('.ra-tool', (x) => x.map((e) => e.querySelector('summary').textContent.trim()));
const openTool = (re) => p.evaluate((src) => { const r = new RegExp(src); for (const d of document.querySelectorAll('.ra-tool')) { if (r.test(d.querySelector('summary').textContent)) { d.open = true; d.scrollIntoView({ block: 'center', behavior: 'smooth' }); return true; } } return false; }, re.source);
let t1 = await tools(); log.push(...t1);
const sawSearch = t1.some((s) => /trip\.search.*ALLOWED/.test(s)), sawDeny = t1.some((s) => /trip\.book.*DENIED/.test(s));
await p.evaluate(() => document.querySelector('#ra-log').scrollTo({ top: 0 })); await sleep(500);
if (sawSearch) { await openTool(/trip\.search.*ALLOWED/); await sleep(500); await call('ok', 'Search Authorized', 'trip.search on eu allowed by the travel service'); await sleep(3200); }
if (sawDeny) { await openTool(/trip\.book.*DENIED/); await sleep(500); await call('deny', 'Booking Denied', 'Missing Permission'); await sleep(3200); }
p.evaluate(() => window.__ov.clear()); r.mark('s4');
await scrollTo(p, '#approvals-section', 70); await sleep(1300);
await waitFor(p, () => document.querySelectorAll('#approvals .pending').length === 1, 15000);
await call('pend', 'Human Approval Required', 'Requested: trip.book on T-1 only'); await ring('#approvals .pending', '#fbbf24'); await sleep(3000);
const approveBtn = await clickText(p, '#approvals button', 'Approve'); await sleep(1500);
await call('info', 'Narrowly Scoped Access', 'New credential: trip.book, scope T-1'); await scrollTo(p, '#credentials', 100); await sleep(2800); p.evaluate(() => window.__ov.unring());
await scrollTo(p, '#real-agent', 70); await sleep(900);
await waitFor(p, () => !document.querySelector('#ra-continue').hidden, 8000); await ring('#ra-continue'); await sleep(700); await p.click('#ra-continue'); p.evaluate(() => window.__ov.unring());
const done2 = await waitFor(p, () => document.querySelectorAll('.ra-agent').length === 2 && !document.querySelector('#ra-send').disabled, 60000);
let t2 = await tools(); log.push('--- after approval', ...t2.slice(t1.length));
const booked = t2.slice(t1.length).some((s) => /trip\.book.*ALLOWED/.test(s)); const ref = (await p.$eval('#ra-log', (e) => e.textContent)).match(/SYN-T-1-\d+/)?.[0];
await openTool(/trip\.book.*ALLOWED/); await sleep(500); await call('ok', 'Booking Authorized', ref ? `Synthetic reference ${ref}` : ''); await sleep(3500);
p.evaluate(() => window.__ov.clear()); r.mark('s5');
await scrollTo(p, '#credentials', 100); await sleep(1300);
let revoked = false;
for (const row of await p.$$('#credentials tbody tr')) { const t = await row.evaluate((e) => e.textContent); if (t.includes('hosted-') && t.includes('trip.book')) { const [btn] = await row.$$('button'); if (btn) { await row.evaluate((e) => window.__ov.ring(e, '#f87171')); await call('info', 'Active credential', 'trip.book, scope T-1'); await sleep(2200); await btn.click(); revoked = true; break; } } }
await sleep(1500); await call('deny', 'Credential Revoked', 'Owner action: revoke'); await sleep(2200); p.evaluate(() => window.__ov.unring());
await scrollTo(p, '#real-agent', 70); await sleep(900);
await p.$eval('#ra-msg', (e) => { e.value = 'Book trip T-1 once more.'; }); await sleep(800); await p.click('#ra-send');
const done3 = await waitFor(p, () => document.querySelectorAll('.ra-agent').length === 3 && !document.querySelector('#ra-send').disabled, 60000);
let t3 = await tools(); log.push('--- after revoke', ...t3.slice(t2.length));
const denied3 = t3.slice(t2.length).some((s) => /trip\.book.*DENIED/.test(s)); const allowed3 = t3.slice(t2.length).some((s) => /trip\.book.*ALLOWED/.test(s));
await openTool(/trip\.book.*DENIED/); await sleep(500); await call('deny', 'Access Denied', 'credential revoked'); await sleep(3500);
r.mark('end');
const out = await r.finish(OUT + '/real-agent-execution.mp4');
const status = await p.evaluate(() => 0).catch(() => 0);
console.log(JSON.stringify({ done1, done2, done3, sawSearch, sawDeny, approveBtn, booked, ref, revoked, denied3, allowed3, log, out }, null, 1));
