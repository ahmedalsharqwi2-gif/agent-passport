// PS-F-004: two concurrent first registrations of the same agent id must not both be told they own it.
import test from "node:test";
import assert from "node:assert/strict";
import { bindAgent } from "../site/sdk/http.js";
import { createD1 } from "../site/sdk/node-d1.js";

test("only one of two concurrent registrations of the same id succeeds", async () => {
  const db = createD1();
  const [a, b] = await Promise.all([
    bindAgent(db, "agent_race", "sess_one", "thumb_one", Date.now()),
    bindAgent(db, "agent_race", "sess_two", "thumb_two", Date.now()),
  ]);
  const wins = [a, b].filter((r) => r.ok);
  assert.equal(wins.length, 1, `exactly one registration may win, got ${JSON.stringify([a, b])}`);
  const stored = await db.prepare("SELECT session, thumb FROM agents WHERE id = ?").bind("agent_race").first();
  const winner = a.ok ? a : b;
  assert.ok(winner);
  assert.equal(stored.thumb, a.ok ? "thumb_one" : "thumb_two");
  const loser = a.ok ? b : a;
  assert.equal(loser.ok, false);
});
