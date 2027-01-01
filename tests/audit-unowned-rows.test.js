// The documents service carries 173 rows written with no owner session, and two of them (seq 178 and 184)
// were written with prev = "genesis" by the old lookup, so that group does not verify as a chain.
// Those rows cannot be attributed to an owner, so they must be reported apart from the owner chains
// instead of making every owner's chain read as broken.
import test from "node:test";
import assert from "node:assert/strict";
import { appendAudit } from "../site/sdk/http.js";
import { sha256hex } from "../site/sdk/protocol.js";
import { startWorld } from "./helpers/world.js";

test("an unowned break is reported separately and does not invalidate owner chains", async () => {
  const w = await startWorld();
  try {
    const now = Date.parse("2026-12-21T03:09:58Z");
    // one owner chain, intact
    await appendAudit(w.DB, "documents", { decision: "allow", n: 1 }, now, "sess_owner");
    await appendAudit(w.DB, "documents", { decision: "allow", n: 2 }, now + 1000, "sess_owner");
    // unowned rows, the second one written the way the old code wrote it
    await appendAudit(w.DB, "documents", { decision: "deny", reason: "no session" }, now + 2000, null);
    const seq = 3, ts = new Date(now + 3000).toISOString();
    const event = JSON.stringify({ decision: "deny", reason: "credential claim check failed (aud: check_failed)" });
    const hash = await sha256hex(JSON.stringify({ service: "documents", seq, ts, event, prev: "genesis" }));
    await w.DB.prepare("INSERT INTO audit (service, seq, ts, event, prev, hash, session) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind("documents", seq, ts, event, "genesis", hash, null).run();

    const chain = await (await fetch(`${w.documents}/api/chain`)).json();
    assert.equal(chain.length, 4);
    assert.equal(chain.valid, true, "owner chains are intact, so the service reads valid");
    assert.equal(chain.chains, 1, "one owner chain");
    assert.equal(chain.unowned.rows, 2, "two rows carry no owner");
    assert.equal(chain.unowned.intact, false, "the unowned group still shows its break");
    assert.equal(chain.unowned.brokenAt, 3, "and names the sequence where it breaks");
  } finally {
    await w.close();
  }
});
