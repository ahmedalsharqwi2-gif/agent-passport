// Records the demo screen capture of a deployed AgentPassport site, with burned-in captions, timed to per-segment audio durations.
// Usage: BASE=https://agent-passport-7aa.pages.dev/ DURS=video/durations.json OUT=/tmp/vid node scripts/record-video.mjs
import puppeteer from 'puppeteer-core';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
const BASE = process.env.BASE || 'https://agent-passport-7aa.pages.dev/';
const OUT = process.env.OUT || '/tmp/vid'; mkdirSync(OUT + '/frames', { recursive: true });
const narr = JSON.parse(readFileSync('video/narration.json', 'utf8'));
const durs = process.env.DURS ? JSON.parse(readFileSync(process.env.DURS, 'utf8')) : narr.map((t) => t.split(' ').length / 2.35);
const GAP = Number(process.env.GAP || 0.7), LEAD = 1.5, TAIL = 2.5;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'], headless: 'new' });
const p = await b.newPage(); await p.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1.5 });
p.on('dialog', async (d) => { await d.accept(); });
await p.goto(BASE, { waitUntil: 'load' });
await p.evaluate(() => {
  const c = document.createElement('div'); c.id = 'cap';
  c.style.cssText = 'position:fixed;left:50%;bottom:22px;transform:translateX(-50%);max-width:1000px;padding:12px 22px;background:rgba(8,12,16,.88);color:#fff;font:600 24px/1.35 system-ui,sans-serif;border-radius:12px;text-align:center;z-index:99999;display:none;box-shadow:0 4px 24px rgba(0,0,0,.5)';
  document.body.appendChild(c);
  const s = document.createElement('style'); s.textContent = '.rec-ring{outline:4px solid #22d3ee !important;outline-offset:3px;transition:outline .2s}'; document.head.appendChild(s);
});
const caption = (t) => p.evaluate((x) => { const c = document.getElementById('cap'); c.textContent = x; c.style.display = x ? 'block' : 'none'; }, t);
const to = (sel) => p.evaluate((s) => document.querySelector(s).scrollIntoView({ behavior: 'smooth', block: 'start' }), sel);
const click = async (xp, scope) => { const root = scope ? await p.$(scope) : p; const [h] = await root.$$(`xpath/.//button[contains(., "${xp}")]`); if (!h) throw new Error('no button ' + xp); await h.evaluate((e) => { e.scrollIntoView({ block: 'center', behavior: 'smooth' }); e.classList.add('rec-ring'); }); await sleep(500); await h.click(); await sleep(400); await h.evaluate((e) => e.classList.remove('rec-ring')); };
const agentClick = async (i, label) => { const cards = await p.$$('#explorer-list article'); const [btn] = await cards[i].$$(`xpath/.//button[contains(., "${label}")]`); await btn.evaluate((e) => { e.scrollIntoView({ block: 'center', behavior: 'smooth' }); e.classList.add('rec-ring'); }); await sleep(500); await btn.click(); await sleep(300); await btn.evaluate((e) => e.classList.remove('rec-ring')); };
const waitHealth = async () => { for (let i = 0; i < 50; i++) { if ((await p.$$eval('#health .pill.ok', (x) => x.length)) === 3) return; await sleep(200); } };

// Segment actions: [fraction of segment, fn]
const SEG = [
  [[0, async () => { await p.evaluate(() => scrollTo(0, 0)); await waitHealth(); }]],
  [[0.05, () => to('#how')]],
  [[0.02, () => to('#explorer')], [0.30, () => agentClick(0, 'trip.search · eu')], [0.62, () => agentClick(0, 'trip.search · mena')]],
  [[0.1, () => agentClick(2, 'doc.read · synthetic:reports')]],
  [[0.02, () => agentClick(1, 'doc.read · synthetic:contracts')], [0.30, () => to('#approvals-section')], [0.45, () => click('Approve', '#approvals')], [0.72, () => agentClick(1, 'doc.read · synthetic:contracts')]],
  [[0.02, () => to('#credentials')], [0.25, async () => { const rows = await p.$$('#credentials tbody tr'); for (const r of rows) { const t = await r.evaluate((e) => e.textContent); if (t.includes('doc-analyst') && t.includes('synthetic:contracts')) { const [btn] = await r.$$('button'); if (btn) { await btn.evaluate((e) => e.classList.add('rec-ring')); await sleep(500); await btn.click(); return; } } } }], [0.55, () => agentClick(1, 'doc.read · synthetic:contracts')]],
  [[0.02, () => to('#playground')], [0.12, () => click('Run all 13')]],
  [[0.02, () => to('#audit')], [0.20, () => click('Verify live chains')], [0.58, () => click('Verify an edited copy')]],
  [[0, async () => { await p.evaluate(() => scrollTo({ top: 0, behavior: 'smooth' })); }]],
];
// Screencast
const cdp = await p.createCDPSession(); const frames = []; let n = 0;
cdp.on('Page.screencastFrame', async (f) => { const name = `${OUT}/frames/f${String(n++).padStart(5, '0')}.jpg`; writeFileSync(name, Buffer.from(f.data, 'base64')); frames.push({ name, t: f.metadata.timestamp }); await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); });
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 85, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
const T0 = Date.now(); const now = () => (Date.now() - T0) / 1000;
const timeline = []; await sleep(LEAD * 1000);
for (let i = 0; i < narr.length; i++) {
  const start = now(); const d = durs[i]; timeline.push({ seg: i + 1, start, dur: d });
  const sentences = narr[i].match(/[^.?!:]+[.?!:]*/g).map((s) => s.trim()).filter(Boolean); const w = sentences.map((s) => s.split(' ').length); const tot = w.reduce((a, c) => a + c, 0);
  let acc = 0; const caps = sentences.map((s, k) => { const o = { at: (acc / tot) * d, s }; acc += w[k]; return o; });
  const jobs = [...SEG[i].map(([f, fn]) => ({ at: f * d, run: fn })), ...caps.map((c) => ({ at: c.at, run: () => caption(c.s) }))].sort((a, b) => a.at - b.at);
  for (const j of jobs) { const wait = start + j.at - now(); if (wait > 0) await sleep(wait * 1000); await j.run(); }
  const rest = start + d + GAP - now(); if (rest > 0) await sleep(rest * 1000); else console.log('segment', i + 1, 'overran by', (-rest).toFixed(2));
}
await caption(''); await sleep(TAIL * 1000);
const total = now(); await cdp.send('Page.stopScreencast');
writeFileSync(`${OUT}/timeline.json`, JSON.stringify({ lead: LEAD, total, timeline, frames }, null, 1));
console.log('total seconds', total.toFixed(1), 'frames', frames.length);
await b.close();
