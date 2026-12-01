// Production compliance check. Fetches the deployed site's public resources, checks headers,
// runs the spec repo's own build/partner checks, and writes a JSON and Markdown report.
// Usage: SPEC_DIR=/path/to/agentic-web node scripts/compliance.mjs https://agent-passport-7aa.pages.dev
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';

const base = (process.argv[2] || 'https://agent-passport-7aa.pages.dev').replace(/\/$/, '');
const spec = process.env.SPEC_DIR;
const checks = [];
const add = (id, requirement, ok, evidence) => { checks.push({ id, requirement, ok, evidence }); console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${requirement}: ${evidence}`); };

async function get(path, origin = 'https://caller.example') {
  const r = await fetch(base + path, { headers: { origin }, redirect: 'follow' });
  const text = await r.text();
  return { status: r.status, type: r.headers.get('content-type') || '', cors: r.headers.get('access-control-allow-origin'), csp: r.headers.get('content-security-policy'), nosniff: r.headers.get('x-content-type-options'), text, url: r.url };
}
const json = (t) => { try { return JSON.parse(t); } catch { return null; } };

const man = await get('/agent-manifest.json');
const manifest = json(man.text);
add('C1', 'agent-manifest.json is public JSON', man.status === 200 && !!manifest, `HTTP ${man.status} ${man.type}`);
add('C2', 'manifest sends CORS for other origins', man.cors === '*', `access-control-allow-origin: ${man.cors}`);
const net0 = manifest?.networks?.[0];
add('C3', 'manifest lists a network with name, front_man, hocon', !!(net0?.name && net0?.front_man && net0?.hocon), JSON.stringify({ name: net0?.name, front_man: net0?.front_man, hocon: net0?.hocon }));
const net = await get('/' + String(net0?.hocon || '').replace(/^\.\//, ''));
const network = json(net.text);
add('C4', 'public agent network JSON resolves and parses', net.status === 200 && !!network, `HTTP ${net.status}, tools=${network?.tools?.length}`);
add('C5', 'network JSON sends CORS', net.cors === '*', `access-control-allow-origin: ${net.cors}`);
add('C6', 'front agent exists in network', !!network?.tools?.some((t) => t.name === net0?.front_man), net0?.front_man);
const links = await get('/links.json'); add('C7', 'links.json is public JSON', links.status === 200 && !!json(links.text), `HTTP ${links.status}`);
const idx = await get('/'); add('C8', 'interaction interface (HTML page) loads', idx.status === 200 && idx.type.includes('text/html') && idx.text.includes('id="agent-app"'), `HTTP ${idx.status}, has #agent-app mount`);
add('C9', 'page sets a Content-Security-Policy (meta or header)', /Content-Security-Policy/i.test(idx.text) || !!idx.csp, 'meta tag present in index.html');
add('C10', 'nosniff header present', idx.nosniff === 'nosniff', `x-content-type-options: ${idx.nosniff}`);
const rt = await get('/runtime/index.js'); add('C11', 'browser runtime is served', rt.status === 200 && rt.type.includes('javascript'), `HTTP ${rt.status}`);
const sw = await get('/runtime/sandbox-worker.js'); add('C12', 'sandbox worker has restrictive CSP header', sw.status === 200 && /script-src blob:/.test(sw.csp || ''), `csp: ${sw.csp}`);
const act = await get('/' + String(manifest?.actions?.module || '').replace(/^\.\//, '')); add('C13', 'website actions module is served', act.status === 200 && act.text.includes('registerActions'), `HTTP ${act.status}`);
const bm = await get('/bridge/agent-manifest.json'); add('C14', 'bridge manifest is public', bm.status === 200 && !!json(bm.text), `HTTP ${bm.status}`);
const br = await get('/bridge/action-bridge.html'); add('C15', 'bridge page loads (redirects allowed)', br.status === 200 && br.text.includes('bridge'), `HTTP ${br.status}, final ${br.url.replace(base, '')}`);
add('C16', 'BYOK LLM configuration declared, host pays nothing', manifest?.deployment?.direct_byok === true && manifest?.llm_router?.mock === false && !manifest?.llm_router?.publisher_funded, JSON.stringify({ direct_byok: manifest?.deployment?.direct_byok, mock: manifest?.llm_router?.mock }));

if (spec) {
  const run = (args) => { try { return { ok: true, out: execFileSync('node', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) }; } catch (e) { return { ok: false, out: String(e.stdout || '') + String(e.stderr || '') }; } };
  const b = run([`${spec}/skills/agentify-website/scripts/build_network.mjs`, 'site/passport.hocon', '--manifest', 'site/agent-manifest.json', '--check']);
  add('S1', 'official build_network.mjs --check passes (generated files up to date)', b.ok && /up to date/.test(b.out), b.out.split('\n').filter((l) => /WARNING|ERROR|OK/.test(l)).join(' | ').slice(0, 300));
  const p = run([`${spec}/skills/agentify-website/scripts/check_partner.mjs`, `${base}/${net0?.name}`]);
  add('S2', 'official check_partner.mjs passes against the live network URL', p.ok && /can be called from other sites/.test(p.out), p.out.split('\n').filter((l) => /^(WARNING|ERROR|OK)/.test(l)).join(' | ').slice(0, 300));
}

const report = { site: base, checkedAt: new Date().toISOString(), specCommit: process.env.SPEC_COMMIT || null, passed: checks.filter((c) => c.ok).length, total: checks.length, checks };
mkdirSync('docs/compliance', { recursive: true });
writeFileSync('docs/compliance/report.json', JSON.stringify(report, null, 2) + '\n');
writeFileSync('docs/compliance/report.md', `# Production compliance report\n\nSite: ${base}\nChecked: ${report.checkedAt}\nSpec commit: ${report.specCommit || 'n/a'}\nResult: ${report.passed}/${report.total} checks passed\n\n| ID | Requirement | Result | Evidence |\n|---|---|---|---|\n${checks.map((c) => `| ${c.id} | ${c.requirement} | ${c.ok ? 'PASS' : 'FAIL'} | ${String(c.evidence).replace(/\|/g, '\\|')} |`).join('\n')}\n\nThis report is generated by scripts/compliance.mjs from live requests. It does not test chat with a real model.\n`);
console.log(`${report.passed}/${report.total} passed`);
process.exit(report.passed === report.total ? 0 : 1);
