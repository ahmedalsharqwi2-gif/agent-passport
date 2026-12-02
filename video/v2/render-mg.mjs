// Deterministic frame-by-frame render of a motion-graphics scene to mp4: node render-mg.mjs <scene> <seconds> <out.mp4>
import puppeteer from 'puppeteer-core';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
const [scene, secs, out] = process.argv.slice(2); const D = Number(secs), FPS = 30, N = Math.round(D * FPS);
const dir = `/tmp/mgf-${scene}`; rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--allow-file-access-from-files'], headless: 'new' });
const p = await b.newPage(); await p.setViewport({ width: 1920, height: 1080 });
p.on('pageerror', (e) => console.log('PAGEERR', e.message)); p.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', m.text()); });
await p.goto('file://' + process.cwd() + '/mg.html'); await p.evaluate(() => document.fonts.ready);
const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-i', '-', '-vf', 'format=yuv420p', '-c:v', 'libx264', '-crf', '15', '-preset', 'medium', '-movflags', '+faststart', out], { stdio: ['pipe', 'inherit', 'inherit'] });
for (let i = 0; i < (scene === 'thumb' ? 1 : N); i++) { const t = i / FPS; await p.evaluate((s, t2, d) => window.render(s, t2, d), scene, t, D); const buf = await p.screenshot({ type: 'jpeg', quality: 93 }); if (scene === 'thumb') { (await import('node:fs')).writeFileSync(out.replace(/\.mp4$/, '.png'), await p.screenshot({ type: 'png' })); (await import('node:fs')).writeFileSync(out.replace(/\.mp4$/, '.jpg'), buf); } ff.stdin.write(buf); }
ff.stdin.end(); await new Promise((r) => ff.on('close', r)); await b.close(); console.log('rendered', scene, N, 'frames');
