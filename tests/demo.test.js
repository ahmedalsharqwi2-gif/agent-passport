import test from 'node:test';
import assert from 'node:assert/strict';
import { DemoWorld } from '../site/demo.js';

test('demo flow: permitted, consent, denied, revoke, replay, audit', async () => {
  const w = await DemoWorld.create();
  await w.setupDefaultCredentials();
  const trip = await w.call('travel-planner', 'trip.search', 'eu');
  assert.equal(trip.allowed, true); assert.ok(trip.data.length > 0);
  const out = await w.call('travel-planner', 'trip.search', 'mena');
  assert.equal(out.allowed, false); assert.equal(out.reason, 'scope not granted');
  const doc = await w.call('doc-analyst', 'doc.read', 'synthetic:reports');
  assert.equal(doc.allowed, false); assert.ok(doc.consentId);
  await w.approve(doc.consentId);
  assert.equal((await w.call('doc-analyst', 'doc.read', 'synthetic:reports')).allowed, true);
  const bad = await w.call('untrusted-agent', 'doc.read', 'synthetic:contracts');
  assert.equal(bad.allowed, false); assert.equal(bad.reason, 'capability not granted');
  const replay = await w.replayLast();
  assert.equal(replay.allowed, false); assert.equal(replay.reason, 'replay');
  await w.revokeAgent('doc-analyst');
  assert.equal((await w.call('doc-analyst', 'doc.read', 'synthetic:reports')).reason, 'credential revoked');
  assert.equal(await w.authz.audit.verifyChain(), true);
});
