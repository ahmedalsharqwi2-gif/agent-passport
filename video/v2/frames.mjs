import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--allow-file-access-from-files'], headless: 'new' });
const jobs = JSON.parse(process.argv[2]); // [[scene,D,[t...]]]
for (const [s, D, ts] of jobs) { const p = await b.newPage(); await p.setViewport({ width: 1920, height: 1080 }); p.on('pageerror', (e) => console.log('PAGEERR', s, e.message)); await p.goto('file://' + process.cwd() + '/mg.html'); await p.evaluate(() => document.fonts.ready);
  for (const t of ts) { await p.evaluate((a, c, d) => window.render(a, c, d), s, t, D); await p.screenshot({ path: `/tmp/fr-${s}-${t}.png` }); } await p.close(); }
await b.close();
