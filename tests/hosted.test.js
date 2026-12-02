// Hosted-agent lifecycle on three real localhost origins. The model here is a TEST DOUBLE that returns scripted tool calls,
// so these tests check the authorization machinery around a model. They are not evidence of real model behavior.
import test from "node:test";
import assert from "node:assert/strict";
import { AgentPassportClient, MemoryKeyStore } from "../site/sdk/client.js";
import { startWorld } from "./helpers/world.js";

const call = (name, args) => ({ candidates: [{ content: { role: "model", parts: [{ functionCall: { name, args } }] } }] });
const say = (text) => ({ candidates: [{ content: { role: "model", parts: [{ text }] } }] });

function scripted(queue) { const seen = []; return { seen, push: (...x) => queue.push(...x), impl: async (_env, req) => { seen.push(req); const next = queue.shift(); assert.ok(next, "model called more often than scripted"); return { model: "test-double", response: typeof next === "function" ? next(req) : next }; } }; }
const lastResult = (req) => req.contents.at(-1).parts[0].functionResponse.response.result;

test("lifecycle: search ok, booking denied, human approves one trip, booking ok, revoke, denied, audit", async () => {
  let approvalId = null;
  const m = scripted([
    call("discover_service", { service: "travel" }), call("call_service", { service: "travel", capability: "trip.search", scope: "eu" }),
    call("request_credential", { service: "travel", capability: "trip.search", scope: "eu" }),
    () => call("call_service", { service: "travel", capability: "trip.search", scope: "eu" }),
    () => call("call_service", { service: "travel", capability: "trip.book", scope: "T-1" }),
    () => call("request_credential", { service: "travel", capability: "trip.book", scope: "T-1" }),
    (req) => { approvalId = lastResult(req).approvalId; return say("Waiting for human approval."); },
  ]);
  const w = await startWorld({ modelImpl: m.impl });
  try {
    const c = await new AgentPassportClient({ issuer: w.issuer, services: { travel: w.travel, documents: w.documents }, store: new MemoryKeyStore() }).init();
    const run = (await c.hostedStart()).body; assert.ok(run.runId);
    // Step 1: model discovers, first search call is denied (no credential yet), it asks, searches, tries booking (denied), asks for approval.
    const s1 = (await c.hostedStep(run.runId, "Find an EU trip and book T-1")).body;
    const tr = s1.trace;
    assert.equal(tr[0].tool, "discover_service"); assert.equal(tr[0].result.ok, true);
    assert.equal(tr[1].result.allowed, false, "no credential yet, the service must deny");
    assert.equal(tr[2].result.status, "issued", "search on eu is inside the owner's grant");
    assert.equal(tr[3].result.allowed, true); assert.ok(tr[3].result.data.length >= 1);
    assert.equal(tr[4].result.allowed, false, "booking with a search credential is denied by the service");
    assert.match(tr[4].result.reason, /not granted/);
    assert.equal(tr[5].result.status, "pending_approval");
    assert.ok(approvalId);
    const ap = (await c.approvals()).body.approvals.find((a) => a.id === approvalId);
    assert.equal(ap.status, "pending"); assert.deepEqual(ap.caps, [{ name: "trip.book", scopes: ["T-1"] }]);
    // Human approves narrowly.
    assert.equal((await c.decide(approvalId, "approve", ["trip.book:T-1"])).body.status, "approved");
    const q2 = [call("check_approval", { approvalId }), () => call("call_service", { service: "travel", capability: "trip.book", scope: "T-1" }), (req) => { assert.match(lastResult(req).data.booking.reference, /^SYN-T-1/); return say("Booked synthetic trip."); }];
    m.push(...q2);
    const s2 = (await c.hostedStep(run.runId, "The human approved. Continue.")).body;
    assert.equal(s2.trace[0].result.status, "issued_after_human_approval");
    assert.equal(s2.trace[1].result.allowed, true);
    // A second trip was never approved: the same credential does not cover it.
    m.push(call("call_service", { service: "travel", capability: "trip.book", scope: "T-2" }), say("T-2 denied."));
    const s3 = (await c.hostedStep(run.runId, "Also book T-2")).body;
    assert.equal(s3.trace[0].result.allowed, false); assert.match(s3.trace[0].result.reason, /scope T-2 not granted/);
    // Owner revokes everything the hosted agent holds. The next protected call is denied by the service.
    const creds = (await c.credentials()).body.credentials.filter((x) => x.sub === run.agentId);
    assert.ok(creds.length >= 2);
    for (const cr of creds) await c.revoke({ jti: cr.jti });
    m.push(call("call_service", { service: "travel", capability: "trip.book", scope: "T-1" }), say("Denied after revoke."));
    const s4 = (await c.hostedStep(run.runId, "Book T-1 again")).body;
    assert.equal(s4.trace[0].result.allowed, false); assert.match(s4.trace[0].result.reason, /revoked/);
    // Audit records the decisions on both sides.
    const issuerAudit = (await c.audit("issuer")).events.map((e) => e.event.decision);
    for (const d of ["hosted_run_started", "agent_grant", "issue", "approval_requested", "human_approve", "revoke"]) assert.ok(issuerAudit.includes(d), "issuer audit has " + d);
    const travelAudit = (await c.audit("travel")).events.map((e) => e.event.decision + ":" + (e.event.reason || ""));
    assert.ok(travelAudit.some((x) => x.startsWith("allow")) && travelAudit.some((x) => /deny:.*revoked/.test(x)));
  } finally { await w.close(); }
});

test("boundaries: outside the grant is denied by the issuer, other sessions cannot touch a run, caps hold", async () => {
  const m = scripted([
    call("request_credential", { service: "travel", capability: "trip.search", scope: "mena" }),
    () => call("request_credential", { service: "travel", capability: "doc.read", scope: "synthetic:contracts" }),
    () => say("Both refused."),
  ]);
  const w = await startWorld({ modelImpl: m.impl });
  try {
    const mk = () => new AgentPassportClient({ issuer: w.issuer, services: { travel: w.travel, documents: w.documents }, store: new MemoryKeyStore() }).init();
    const a = await mk(), b = await mk();
    const run = (await a.hostedStart()).body;
    const s = (await a.hostedStep(run.runId, "get mena and contracts")).body;
    assert.equal(s.trace[0].result.status, "denied"); assert.match(s.trace[0].result.reason, /outside what the owner delegated/);
    assert.equal(s.trace[1].result.ok, false);
    // Another owner session cannot read or drive this run.
    assert.equal((await b.hostedRun(run.runId)).status, 404);
    assert.equal((await b.hostedStep(run.runId, "hi")).status, 404);
    // Without an owner proof nothing is reachable.
    assert.equal((await fetch(`${w.issuer}/api/hosted/runs`, { method: "POST", body: "{}" })).status, 401);
    // Run limit per session.
    for (let i = 0; i < 4; i++) assert.equal((await a.hostedStart()).status, 201);
    assert.equal((await a.hostedStart()).status, 429);
    // Grant is per agent key and is not usable by an unrelated key.
    const forged = await fetch(`${w.issuer}/api/agent/credentials`, { method: "POST", headers: { "content-type": "application/json", "x-agent": "A".repeat(43), "x-agent-proof": "x" }, body: JSON.stringify({ audience: w.travel, capabilities: [{ name: "trip.search", scopes: ["eu"] }] }) });
    assert.equal(forged.status, 403);
  } finally { await w.close(); }
});

test("daily model-call cap stops the loop and nothing is called past it", async () => {
  let n = 0;
  const impl = async () => { n++; return { model: "test-double", response: call("discover_service", { service: "travel" }) }; };
  const w = await startWorld({ modelImpl: impl });
  try {
    const c = await new AgentPassportClient({ issuer: w.issuer, services: { travel: w.travel, documents: w.documents }, store: new MemoryKeyStore() }).init();
    const run = (await c.hostedStart()).body;
    const r = (await c.hostedStep(run.runId, "loop")).body;
    assert.ok(n <= 8, "a single step is bounded"); assert.match(r.text, /step limit|stopped/);
    for (let i = 0; i < 3; i++) await c.hostedStep(run.runId, "again");
    assert.ok(n <= 14, "per-run cap of 14 model calls holds, got " + n);
  } finally { await w.close(); }
});

test("model provider: one retry on 429 or 503 repeats only the model request, never a tool call", async () => {
  const { geminiCall } = await import("../site/sdk/hosted.js");
  const statuses = [503, 200]; let n = 0;
  const fake = async () => { const s = statuses[n++]; return { ok: s === 200, status: s, text: async () => (s === 200 ? JSON.stringify({ candidates: [] }) : "busy") }; };
  const r = await geminiCall({ GEMINI_API_KEY: "test" }, {}, fake); assert.equal(n, 2); assert.deepEqual(r.response, { candidates: [] });
  n = 0; statuses.splice(0, 2, 429, 429);
  await assert.rejects(() => geminiCall({ GEMINI_API_KEY: "test" }, {}, fake), (e) => e.status === 502 && e.providerStatus === 429); assert.equal(n, 2, "only one retry");
  n = 0; statuses.splice(0, 2, 400, 200);
  await assert.rejects(() => geminiCall({ GEMINI_API_KEY: "test" }, {}, fake), (e) => e.providerStatus === 400); assert.equal(n, 1, "no retry on a client error");
});
