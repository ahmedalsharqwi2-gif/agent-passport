import test from "node:test";
import assert from "node:assert/strict";
import { AgentPassportClient, MemoryKeyStore } from "../site/sdk/client.js";
import { runAll } from "../site/sdk/scenarios.js";
import { startWorld } from "./helpers/world.js";

test("all 13 playground scenarios pass against three real localhost origins", async () => {
  const w = await startWorld();
  try {
    const c = await new AgentPassportClient({ issuer: w.issuer, services: { travel: w.travel, documents: w.documents }, store: new MemoryKeyStore() }).init();
    const res = await runAll(c);
    for (const r of res) console.log(r.pass ? "PASS" : "FAIL", r.id, r.title, "|", r.http, r.reason);
    assert.equal(res.length, 13);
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
  const res = await runAll(offline(), null, { onProgress: (p) => seen.push(p) });
  assert.equal(seen.length, 13);
  assert.deepEqual(seen.map((p) => p.index), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  assert.equal(seen[0].total, 13);
  assert.equal(seen[0].done, 0);
  assert.equal(seen.at(-1).done, 12);
  assert.ok(seen.every((p) => typeof p.scenario.title === "string" && p.scenario.title.length > 0));
  assert.equal(res.length, 13);
  assert.ok(res.every((r) => r.pass === false));
});

test("runAll counts the passes so far and honours a subset", async () => {
  const seen = [];
  const res = await runAll(offline(), [2, 5], { onProgress: (p) => seen.push(p) });
  assert.deepEqual(seen.map((p) => p.index), [1, 2]);
  assert.equal(seen[1].total, 2);
  assert.equal(seen[1].done, 1);
  assert.equal(seen[1].passed, 0);
  assert.deepEqual(res.map((r) => r.id), [2, 5]);
});

test("runAll still runs with no progress callback", async () => {
  const res = await runAll(offline(), [1]);
  assert.equal(res.length, 1);
  assert.equal(res[0].id, 1);
});
