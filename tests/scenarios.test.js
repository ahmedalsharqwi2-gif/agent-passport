import test from "node:test";
import assert from "node:assert/strict";
import { AgentPassportClient, MemoryKeyStore } from "../site/sdk/client.js";
import { runAll } from "../site/sdk/scenarios.js";
import { startWorld } from "./helpers/world.js";

test("all 16 playground scenarios pass against three real localhost origins", async () => {
  const w = await startWorld();
  try {
    const c = await new AgentPassportClient({ issuer: w.issuer, services: { travel: w.travel, documents: w.documents }, store: new MemoryKeyStore() }).init();
    const res = await runAll(c);
    for (const r of res) console.log(r.pass ? "PASS" : "FAIL", r.id, r.title, "|", r.http, r.reason);
    assert.equal(res.length, 16);
    assert.deepEqual(res.filter((r) => !r.pass).map((r) => r.id), []);
    // audit chains exist on both services and the issuer
    for (const s of ["travel", "documents", "issuer"]) assert.ok((await c.audit(s)).events.length > 0);
  } finally { await w.close(); }
});

// The playground's progress contract: the page names the scenario in flight and counts what is done.
// A client whose every call fails keeps this offline; each scenario ends as a failure, never a hang.
const offline = () => new Proxy({}, { get: () => async () => { throw new Error("offline"); } });

test("runAll reports every scenario, in order, before running it", async () => {
  const seen = [];
  const res = await runAll(offline(), null, (p) => seen.push(p));
  const starts = seen.filter((p) => p.phase === "start");
  assert.equal(starts.length, 16);
  assert.deepEqual(starts.map((p) => p.index), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
  assert.equal(starts[0].total, 16);
  assert.ok(starts.every((p) => typeof p.title === "string" && p.title.length > 0));
  assert.equal(res.length, 16);
  assert.ok(res.every((r) => r.pass === false));
});

test("runAll closes each scenario with its result, and counts what is done", async () => {
  const seen = [];
  const res = await runAll(offline(), [2, 5], (p) => seen.push(p));
  const done = seen.filter((p) => p.phase === "done");
  assert.deepEqual(seen.filter((p) => p.phase === "start").map((p) => p.index), [1, 2]);
  assert.deepEqual(done.map((p) => p.index), [1, 2]);
  assert.equal(done[1].total, 2);
  assert.equal(done[0].pass, false);
  assert.deepEqual(res.map((r) => r.id), [2, 5]);
});

test("runAll still runs with no progress callback", async () => {
  const res = await runAll(offline(), [1]);
  assert.equal(res.length, 1);
  assert.equal(res[0].id, 1);
});
