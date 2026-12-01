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
