// PS-F-005: a bounded scan must never read as proof of the whole history. The endpoint reports the total row
// count, the verified sequence range and whether coverage is full or partial.
import test from "node:test";
import assert from "node:assert/strict";
import { startWorld } from "./helpers/world.js";

test("coverage is full for a small chain and partial beyond the 5,000 row cap", async () => {
  const w = await startWorld();
  try {
    const small = await (await fetch(`${w.documents}/api/chain`)).json();
    assert.equal(small.coverage, "full");
    assert.equal(small.total, 0);
    assert.equal(small.firstSeq, null);

    const insert = w.DB.prepare("INSERT INTO audit (service, seq, ts, event, prev, hash, session) VALUES (?, ?, ?, ?, ?, ?, ?)");
    const ts = "2026-12-31T00:00:00.000Z";
    for (let i = 0; i < 5001; i++) await insert.bind("documents", i, ts, "{}", "genesis", "h" + i, null).run();

    const big = await (await fetch(`${w.documents}/api/chain`)).json();
    assert.equal(big.total, 5001);
    assert.equal(big.length, 5000, "the scan stops at the cap");
    assert.equal(big.coverage, "partial", "and says so");
    assert.equal(big.firstSeq, 0);
    assert.equal(big.lastSeq, 4999);
  } finally {
    await w.close();
  }
});
