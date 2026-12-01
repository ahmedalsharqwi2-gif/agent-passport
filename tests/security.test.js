import test from 'node:test';
import assert from 'node:assert/strict';
import { SignJWT, exportJWK, generateKeyPair } from '../site/vendor/jose/index.js';
import { generateAgentKeys, Registry, Authorizer, issueCredential, signRequest, assertSafeUrl, fetchManifest, escapeHtml, validateManifest } from '../site/sdk/index.js';

async function world(opts = {}) {
  const registry = new Registry();
  const mk = async (id, caps) => {
    const k = await generateAgentKeys();
    registry.register({ id, name: id, publicKey: k.publicJwk, capabilities: caps });
    return { id, ...k };
  };
  const issuer = await mk('issuer-1', []);
  const travel = await mk('travel-planner', [{ name: 'trip.search', scopes: ['eu'] }]);
  const docs = await mk('doc-analyst', [{ name: 'doc.read', scopes: ['synthetic'] }]);
  const rogue = await mk('rogue-agent', []);
  const authz = new Authorizer({ registry, audienceId: 'doc-service', ...opts });
  const cred = (subj, caps, extra = {}) => issueCredential({ issuerId: 'issuer-1', issuerKey: issuer.privateKey, issuerKid: issuer.publicJwk.kid, subject: subj.id, audience: 'doc-service', capabilities: caps, ...extra });
  const req = (agent, credential, cap, scope, extra = {}) => signRequest({ agentId: agent.id, agentKey: agent.privateKey, agentKid: agent.publicJwk.kid, audience: 'doc-service', credential, capability: cap, scope, ...extra });
  return { registry, authz, issuer, travel, docs, rogue, cred, req };
}

test('allows a granted capability and scope', async () => {
  const w = await world();
  const c = await w.cred(w.docs, [{ name: 'doc.read', scopes: ['synthetic'] }]);
  const r = await w.authz.authorize(await w.req(w.docs, c, 'doc.read', 'synthetic'));
  assert.equal(r.allowed, true);
});
test('denies by default: no credential material', async () => {
  const w = await world();
  const r = await w.authz.authorize(await w.req(w.rogue, 'not-a-jwt', 'doc.read', 'synthetic'));
  assert.equal(r.allowed, false);
});
test('rejects a forged credential (signed by an unknown key)', async () => {
  const w = await world();
  const { privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
  const forged = await new SignJWT({ caps: [{ name: 'doc.read', scopes: ['synthetic'] }] })
    .setProtectedHeader({ alg: 'EdDSA', kid: w.issuer.publicJwk.kid, typ: 'ap-credential+jwt' })
    .setIssuer('issuer-1').setSubject('rogue-agent').setAudience('doc-service').setIssuedAt().setExpirationTime('1h').setJti('x').sign(privateKey);
  const r = await w.authz.authorize(await w.req(w.rogue, forged, 'doc.read', 'synthetic'));
  assert.equal(r.allowed, false); assert.match(r.reason, /credential verification failed/);
});
test('rejects an expired credential', async () => {
  const w = await world();
  const old = Date.now() - 7200_000;
  const c = await w.cred(w.docs, [{ name: 'doc.read', scopes: ['synthetic'] }], { now: old, ttlSeconds: 60 });
  const r = await w.authz.authorize(await w.req(w.docs, c, 'doc.read', 'synthetic'));
  assert.equal(r.allowed, false); assert.match(r.reason, /credential verification failed/);
});
test('rejects a revoked credential', async () => {
  const w = await world();
  const c = await w.cred(w.docs, [{ name: 'doc.read', scopes: ['synthetic'] }]);
  const { jti } = (await import('../site/vendor/jose/index.js')).decodeJwt(c);
  await w.authz.revoke(jti, 'test');
  const r = await w.authz.authorize(await w.req(w.docs, c, 'doc.read', 'synthetic'));
  assert.equal(r.allowed, false); assert.equal(r.reason, 'credential revoked');
});
test('rejects wrong audience', async () => {
  const w = await world();
  const c = await issueCredential({ issuerId: 'issuer-1', issuerKey: w.issuer.privateKey, issuerKid: w.issuer.publicJwk.kid, subject: 'doc-analyst', audience: 'other-service', capabilities: [{ name: 'doc.read', scopes: ['synthetic'] }] });
  const r = await w.authz.authorize(await w.req(w.docs, c, 'doc.read', 'synthetic'));
  assert.equal(r.allowed, false); assert.match(r.reason, /credential verification failed/);
});
test('rejects replay of a signed request', async () => {
  const w = await world();
  const c = await w.cred(w.docs, [{ name: 'doc.read', scopes: ['synthetic'] }]);
  const rq = await w.req(w.docs, c, 'doc.read', 'synthetic');
  assert.equal((await w.authz.authorize(rq)).allowed, true);
  const again = await w.authz.authorize(rq);
  assert.equal(again.allowed, false); assert.equal(again.reason, 'replay');
});
test('rejects scope and capability escalation', async () => {
  const w = await world();
  const c = await w.cred(w.docs, [{ name: 'doc.read', scopes: ['synthetic'] }]);
  const a = await w.authz.authorize(await w.req(w.docs, c, 'doc.read', 'real-customer-docs'));
  assert.equal(a.reason, 'scope not granted');
  const b = await w.authz.authorize(await w.req(w.docs, c, 'doc.write', 'synthetic'));
  assert.equal(b.reason, 'capability not granted');
});
test('rejects credential presented by a different agent (subject mismatch)', async () => {
  const w = await world();
  const c = await w.cred(w.docs, [{ name: 'doc.read', scopes: ['synthetic'] }]);
  const r = await w.authz.authorize(await w.req(w.rogue, c, 'doc.read', 'synthetic'));
  assert.equal(r.allowed, false); assert.equal(r.reason, 'credential subject mismatch');
});
test('rejects alg=none and HS256 tokens', async () => {
  const w = await world();
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const none = `${b64({ alg: 'none', typ: 'ap-request+jwt', kid: w.rogue.publicJwk.kid })}.${b64({ iss: 'rogue-agent', aud: 'doc-service' })}.`;
  assert.equal((await w.authz.authorize(none)).allowed, false);
  const hs = await new SignJWT({}).setProtectedHeader({ alg: 'HS256', typ: 'ap-request+jwt', kid: w.rogue.publicJwk.kid }).setIssuer('rogue-agent').setAudience('doc-service').sign(new TextEncoder().encode('0123456789abcdef0123456789abcdef'));
  assert.equal((await w.authz.authorize(hs)).allowed, false);
});
test('human consent: approve allows, reject denies, revoke after approval denies', async () => {
  const w = await world({ requireConsent: true });
  const c = await w.cred(w.docs, [{ name: 'doc.read', scopes: ['synthetic'] }]);
  const r1 = await w.authz.authorize(await w.req(w.docs, c, 'doc.read', 'synthetic'));
  assert.equal(r1.allowed, false); assert.ok(r1.consentId);
  await w.authz.approve(r1.consentId);
  const r2 = await w.authz.authorize(await w.req(w.docs, c, 'doc.read', 'synthetic'));
  assert.equal(r2.allowed, true);
  await w.authz.revoke((await import('../site/vendor/jose/index.js')).decodeJwt(c).jti, 'user revoked');
  const r3 = await w.authz.authorize(await w.req(w.docs, c, 'doc.read', 'synthetic'));
  assert.equal(r3.allowed, false);
  const r4 = await w.authz.authorize(await w.req(w.docs, await w.cred(w.docs, [{ name: 'doc.read', scopes: ['synthetic'] }]), 'doc.read', 'synthetic'));
  await w.authz.reject(r4.consentId);
  assert.ok(w.authz.audit.entries.some((e) => e.event.decision === 'human_reject'));
});
test('audit log chain verifies and detects tampering', async () => {
  const w = await world();
  await w.authz.authorize('garbage'); await w.authz.authorize('garbage2');
  assert.equal(await w.authz.audit.verifyChain(), true);
  w.authz.audit.entries[0].event.reason = 'edited';
  assert.equal(await w.authz.audit.verifyChain(), false);
});
test('SSRF guard blocks non-https, loopback, private, metadata, odd encodings, userinfo', () => {
  for (const u of ['http://example.com/m.json', 'https://localhost/m', 'https://127.0.0.1/m', 'https://10.0.0.5/m', 'https://192.168.1.1/m', 'https://169.254.169.254/latest', 'https://[::1]/m', 'https://2130706433/m', 'https://0x7f000001/m', 'https://user:pw@example.com/m', 'https://intranet/m', 'https://svc.internal/m'])
    assert.throws(() => assertSafeUrl(u), undefined, u);
  assert.doesNotThrow(() => assertSafeUrl('https://example.com/agent.json'));
});
test('fetchManifest refuses oversize bodies and invalid manifests', async () => {
  const big = async () => ({ ok: true, text: async () => 'x'.repeat(70000) });
  await assert.rejects(fetchManifest('https://example.com/a.json', { fetchImpl: big }), /too large/);
  const bad = async () => ({ ok: true, text: async () => JSON.stringify({ id: 'x' }) });
  await assert.rejects(fetchManifest('https://example.com/a.json', { fetchImpl: bad }), /invalid manifest/);
});
test('manifest schema rejects private keys and malformed capability names', async () => {
  const k = await generateAgentKeys({ extractable: true });
  const priv = await exportJWK(k.privateKey);
  assert.throws(() => validateManifest({ id: 'agent-x', name: 'x', publicKey: priv, capabilities: [] }), /publicKey/);
  assert.throws(() => validateManifest({ id: 'agent-x', name: 'x', publicKey: k.publicJwk, capabilities: [{ name: 'DROP TABLE', scopes: [] }] }), /capability name/);
});
test('escapeHtml neutralizes markup and attribute breakouts (injection/XSS payloads in manifests)', () => {
  const out = escapeHtml('<img src=x onerror=alert(1)>"\'`&');
  assert.ok(!/[<>"'`]/.test(out.replace(/&(amp|lt|gt|quot|#39|#96);/g, '')));
});

test('human consent: "limit" below the requested scope rejects; limit including it approves', async () => {
  const w = await world({ requireConsent: true });
  const c = await w.cred(w.docs, [{ name: 'doc.read', scopes: ['synthetic'] }]);
  const r1 = await w.authz.authorize(await w.req(w.docs, c, 'doc.read', 'synthetic'));
  await w.authz.approve(r1.consentId, { limitScopes: [] });
  assert.ok(w.authz.audit.entries.some((e) => e.event.decision === 'human_reject'));
  const r2 = await w.authz.authorize(await w.req(w.docs, c, 'doc.read', 'synthetic'));
  await w.authz.approve(r2.consentId, { limitScopes: ['synthetic'] });
  assert.equal((await w.authz.authorize(await w.req(w.docs, c, 'doc.read', 'synthetic'))).allowed, true);
});
test('consent can be required per capability', async () => {
  const w = await world({ requireConsent: (cap) => cap === 'doc.read' });
  const c = await w.cred(w.travel, [{ name: 'trip.search', scopes: ['eu'] }]);
  assert.equal((await w.authz.authorize(await w.req(w.travel, c, 'trip.search', 'eu'))).allowed, true);
});
