// Regression test for the Documents chain failure reported on 2027-01-01.
// Two requests that carry no credential (so the service cannot resolve an owner session)
// must not break the service's audit chain. Before the fix the second anonymous row was
// written with prev = "genesis" and /api/chain reported valid:false forever.
import test from "node:test";
import assert from "node:assert/strict";
import { startWorld } from "./helpers/world.js";

const anonInvoke = (origin, capability = "doc.read", scope = "synthetic:reports") =>
  fetch(`${origin}/api/invoke`, {
    method: "POST",
    headers: { authorization: "AgentPassport not-a-token", "content-type": "application/json" },
    body: JSON.stringify({ capability, scope, params: {} }),
  });

test("two requests with no owner session leave the service chain valid", async () => {
  const w = await startWorld();
  try {
    const first = await anonInvoke(w.documents);
    const second = await anonInvoke(w.documents);
    assert.equal(first.status >= 400, true);
    assert.equal(second.status >= 400, true);

    const chain = await (await fetch(`${w.documents}/api/chain`)).json();
    assert.equal(chain.length, 2, "both anonymous requests are recorded");
    assert.equal(chain.valid, true, `chain must stay valid, got valid=${chain.valid}`);
  } finally {
    await w.close();
  }
});
