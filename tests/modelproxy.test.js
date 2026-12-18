// The publisher-funded model router: the site pays, so the page runs with no key.
// These tests use a fake upstream; they check the routing, the daily cap and the key
// handling around the model, not any model's answers.
import test from "node:test";
import assert from "node:assert/strict";
import { createModelProxy } from "../site/sdk/modelproxy.js";
import { createD1 } from "../site/sdk/node-d1.js";

const ORIGIN = "http://127.0.0.1:8780";
const json = (b, st = 200) => new Response(JSON.stringify(b), { status: st, headers: { "content-type": "application/json", "access-control-allow-origin": ORIGIN } });

function setup({ env = {}, calls = 0, now = 1_700_000_000_000 } = {}) {
  const db = createD1();
  const day = new Date(now).toISOString().slice(0, 10);
  if (calls) db.raw.prepare("INSERT INTO llm_usage (day, calls) VALUES (?, ?)").run(day, calls);
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, init });
    return new Response(JSON.stringify({ id: "x", object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }] }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const route = createModelProxy({ fetchImpl, now: () => now });
  const call = (body, headers = { origin: ORIGIN }) => route({
    request: new Request(ORIGIN + "/api/llm/v1/chat/completions", { method: "POST", headers, body: JSON.stringify(body) }),
    env: { DB: db, APP_ORIGINS: "", OTARI_API_KEY: "otari_test_key_123456", OTARI_MODEL: "openai/gpt-oss-120b", ...env },
    db,
    raw: JSON.stringify(body),
    reply: json,
  });
  return { db, day, seen, call };
}

test("no key on the server: a 200 chat answer asks the visitor for their own key", async () => {
  const s = setup({ env: { OTARI_API_KEY: "" } });
  const r = await s.call({ messages: [{ role: "user", content: "hi" }] });
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.match(body.choices[0].message.content, /AI model settings/);
  assert.equal(s.seen.length, 0, "no upstream call without a key");
});

test("daily cap: stops with a clear 200 answer and never calls the provider", async () => {
  const s = setup({ env: { LLM_DAILY_CAP: "5" }, calls: 5 });
  const r = await s.call({ messages: [{ role: "user", content: "hi" }] });
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.match(body.choices[0].message.content, /quota for today is used up/);
  assert.equal(s.seen.length, 0);
});

test("the site's key stays on the server and the model is the site's", async () => {
  const s = setup();
  const r = await s.call({ model: "visitor/model", messages: [{ role: "user", content: "hi" }], api_key: "sk-visitor" });
  assert.equal(r.status, 200);
  assert.equal(s.seen.length, 1);
  const { url, init } = s.seen[0];
  assert.equal(url, "https://eu.api.otari.ai/api/v1/chat/completions");
  assert.equal(init.headers.authorization, "Bearer otari_test_key_123456");
  const sent = JSON.parse(init.body);
  assert.equal(sent.model, "openai/gpt-oss-120b");
  assert.equal(sent.api_key, undefined, "a key in the body is not forwarded");
  assert.equal(JSON.stringify(await r.json()).includes("otari_test_key"), false, "the key never comes back");
  const row = s.db.raw.prepare("SELECT calls FROM llm_usage WHERE day = ?").get(s.day);
  assert.equal(row.calls, 1, "the call is counted");
});

test("another site's page cannot spend this site's quota", async () => {
  const s = setup();
  const r = await s.call({ messages: [] }, { origin: "https://evil.example" });
  assert.equal(r.status, 403);
  assert.equal(s.seen.length, 0);
});

test("a provider failure is a clear 502, not a crash", async () => {
  const s = setup();
  const route = createModelProxy({ fetchImpl: async () => new Response("nope", { status: 500 }), now: () => 1_700_000_000_000 });
  const r = await route({
    request: new Request(ORIGIN + "/api/llm/v1/chat/completions", { method: "POST", headers: { origin: ORIGIN }, body: "{}" }),
    env: { DB: s.db, APP_ORIGINS: "", OTARI_API_KEY: "otari_test_key_123456", OTARI_MODEL: "m" },
    db: s.db, raw: "{}", reply: json,
  });
  assert.equal(r.status, 502);
  const body = await r.json();
  assert.match(body.error.message, /AI model settings/);
});
