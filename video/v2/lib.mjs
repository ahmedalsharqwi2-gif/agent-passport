// Shared helpers: real-browser screencast recording of the deployed site with an overlay layer, and mp4 assembly.
import puppeteer from 'puppeteer-core';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const OVERLAY = () => {
  // Display-only: replaces the model provider name in visible text with a neutral label, so no third-party brand is on screen.
  const swap = (s) => s.replace(/Google Gemini/gi, 'a real language model').replace(/gemini[-\w.]*/gi, 'Real Language Model').replace(/\bGemini\b/g, 'the language model');
  const walk = (n) => { const w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT); let t; while ((t = w.nextNode())) { if (/gemini/i.test(t.nodeValue)) t.nodeValue = swap(t.nodeValue); } };
  addEventListener('DOMContentLoaded', () => {
    walk(document.body); new MutationObserver((ms) => { for (const m of ms) { if (m.type === 'characterData') { if (/gemini/i.test(m.target.nodeValue)) m.target.nodeValue = swap(m.target.nodeValue); } else m.addedNodes.forEach((a) => { if (a.nodeType === 1) walk(a); else if (a.nodeType === 3 && /gemini/i.test(a.nodeValue)) a.nodeValue = swap(a.nodeValue); }); } }).observe(document.body, { childList: true, subtree: true, characterData: true });
    const st = document.createElement('style');
    st.textContent = `.ov-wrap{position:fixed;z-index:99999;pointer-events:none;font:600 15px/1.2 Inter,system-ui,sans-serif;color:#fff}
    .ov-tl{left:14px;top:60px;display:flex;flex-direction:column;gap:6px;align-items:flex-start}.ov-tr{right:14px;top:60px;display:flex;flex-direction:column;gap:6px;align-items:flex-end}
    .ov-chip{padding:6px 12px;border-radius:99px;background:rgba(8,12,18,.9);border:1px solid #22d3ee;letter-spacing:.02em}
    .ov-chip.live::before{content:"";display:inline-block;width:8px;height:8px;border-radius:50%;background:#10b981;margin-right:8px;box-shadow:0 0 8px #10b981}
    .ov-center{left:50%;top:78px;transform:translateX(-50%);display:flex;flex-direction:column;gap:8px;align-items:center}
    .ov-call{padding:12px 26px;border-radius:14px;background:rgba(8,12,18,.94);font:700 28px/1.15 Inter,system-ui,sans-serif;border:2px solid;box-shadow:0 8px 30px rgba(0,0,0,.5);animation:ovin .3s ease-out}
    .ov-call small{display:block;font:500 16px/1.3 Inter,system-ui,sans-serif;opacity:.85;margin-top:4px}
    .ov-call.ok{border-color:#10b981;color:#6ee7b7}.ov-call.deny{border-color:#f87171;color:#fca5a5}.ov-call.pend{border-color:#fbbf24;color:#fde68a}.ov-call.info{border-color:#22d3ee;color:#a5f3fc}
    @keyframes ovin{from{opacity:0;transform:translateY(-8px)}to{opacity:1;transform:none}}
    .ov-ring{outline:4px solid var(--ringc,#22d3ee)!important;outline-offset:4px;border-radius:8px;transition:outline-color .2s}`;
    document.head.appendChild(st);
    const mk = (c) => { const d = document.createElement('div'); d.className = 'ov-wrap ' + c; document.body.appendChild(d); return d; };
    const tl = mk('ov-tl'), tr = mk('ov-tr'), ce = mk('ov-center');
    const chip = (box, text, cls = '') => { const d = document.createElement('div'); d.className = 'ov-chip ' + cls; d.textContent = text; box.appendChild(d); return d; };
    chip(tl, 'Synthetic Data \u2014 No Real Transactions');
    window.__ov = {
      live() { chip(tr, 'Live AI Agent', 'live'); chip(tr, 'Real Language Model'); },
      note(text) { return chip(tr, text); },
      call(kind, title, sub) { ce.innerHTML = ''; const d = document.createElement('div'); d.className = 'ov-call ' + kind; d.textContent = title; if (sub) { const s = document.createElement('small'); s.textContent = sub; d.appendChild(s); } ce.appendChild(d); },
      clear() { ce.innerHTML = ''; },
      ring(el, c) { el.style.setProperty('--ringc', c || '#22d3ee'); el.classList.add('ov-ring'); },
      unring() { document.querySelectorAll('.ov-ring').forEach((e) => e.classList.remove('ov-ring')); },
    };
  });
};
export async function startRec({ base, outDir, width = 1280, height = 720, live = false }) {
  mkdirSync(outDir + '/frames', { recursive: true });
  const b = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox', '--hide-scrollbars'], headless: 'new' });
  const p = await b.newPage(); await p.setViewport({ width, height, deviceScaleFactor: 1.5 });
  p.on('dialog', (d) => d.accept());
  const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/status of (401|403|409)/.test(m.text())) errs.push(m.text()); });
  await p.evaluateOnNewDocument(OVERLAY);
  await p.goto(base, { waitUntil: 'load' });
  await p.evaluate(() => { document.documentElement.setAttribute('data-theme', 'dark'); });
  if (live) await p.evaluate(() => window.__ov.live());
  const cdp = await p.createCDPSession(); const frames = []; let n = 0; const marks = {};
  cdp.on('Page.screencastFrame', async (f) => { const name = `${outDir}/frames/f${String(n++).padStart(6, '0')}.jpg`; writeFileSync(name, Buffer.from(f.data, 'base64')); frames.push({ name, t: Date.now() }); await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
  const t0 = Date.now();
  return { b, p, errs, marks, mark: (k) => { marks[k] = (Date.now() - (frames[0]?.t ?? Date.now())) / 1000; }, frames,
    async finish(outMp4) {
      await sleep(600); await cdp.send('Page.stopScreencast'); await b.close();
      const lines = frames.map((f, i) => `file '${f.name}'\nduration ${(((frames[i + 1]?.t ?? f.t + 600) - f.t) / 1000).toFixed(4)}`).join('\n');
      writeFileSync(outDir + '/concat.txt', lines + `\nfile '${frames.at(-1).name}'\n`);
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', outDir + '/concat.txt', '-vf', 'fps=30,scale=1920:1080,format=yuv420p', '-c:v', 'libx264', '-crf', '16', '-preset', 'medium', '-movflags', '+faststart', outMp4]);
      const total = (frames.at(-1).t - frames[0].t) / 1000 + 0.6; writeFileSync(outMp4.replace(/\.mp4$/, '.marks.json'), JSON.stringify({ total, marks: Object.fromEntries(Object.entries(marks).map(([k, v]) => [k, v])), errors: errs }, null, 1));
      rmSync(outDir + '/frames', { recursive: true, force: true }); return { total, errs };
    } };
}
export const scrollTo = (p, sel, off = 90) => p.evaluate((s, o) => { const e = document.querySelector(s); window.scrollTo({ top: e.getBoundingClientRect().top + scrollY - o, behavior: 'smooth' }); }, sel, off);
export const waitFor = async (p, fn, ms = 60000, ...a) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await p.evaluate(fn, ...a).catch(() => false)) return true; await sleep(200); } return false; };
export const clickText = async (p, sel, text) => { for (const h of await p.$$(sel)) { if ((await h.evaluate((e) => e.textContent)).includes(text)) { await h.evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'smooth' })); await sleep(350); await h.click(); return true; } } return false; };
