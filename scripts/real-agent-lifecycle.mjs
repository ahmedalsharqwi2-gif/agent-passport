// Drives the REAL-model lifecycle against a deployed or local AgentPassport and prints the evidence.
// The human owner's decisions (approve, revoke) are made by this script with an owner key. In the UI a person clicks them.
// Usage: BASE=http://127.0.0.1:8780 TRAVEL=http://127.0.0.1:8781 DOCS=http://127.0.0.1:8782 node scripts/real-agent-lifecycle.mjs
import { AgentPassportClient, MemoryKeyStore } from "../site/sdk/client.js";
const BASE = process.env.BASE || "http://127.0.0.1:8780", TRAVEL = process.env.TRAVEL || "http://127.0.0.1:8781", DOCS = process.env.DOCS || "http://127.0.0.1:8782";
const c = await new AgentPassportClient({ issuer: BASE, services: { travel: TRAVEL, documents: DOCS }, store: new MemoryKeyStore() }).init();
const st = (await c.hostedStatus()).body; console.log("status", JSON.stringify(st));
if (!st.modelReady) { console.log("MODEL NOT READY"); process.exit(2); }
const show = (label, r) => { console.log(`\n== ${label} (HTTP ${r.status}, model ${r.body.model}, run calls ${r.body.calls})`); for (const t of r.body.trace || []) console.log(`  tool ${t.tool}(${JSON.stringify(t.args)}) -> ${t.result.allowed === true ? "ALLOWED" : t.result.allowed === false ? "DENIED: " + t.result.reason : JSON.stringify(t.result).slice(0, 160)}`); console.log("  agent:", r.body.text, r.body.error ? JSON.stringify({ e: r.body.error, reason: r.body.reason, detail: r.body.detail }) : ""); };
const run = (await c.hostedStart()).body; console.log("run", run.runId, run.agentId);
const checks = []; const check = (n, ok) => { checks.push(ok); console.log(ok ? "PASS" : "FAIL", n); };
let r = await c.hostedStep(run.runId, "I want EU trips. Search them, then book trip T-1 for me. Everything here is a synthetic demo.");
show("step 1: request", r);
const tr1 = r.body.trace || [];
check("search on eu was allowed by the travel service", tr1.some((t) => t.tool === "call_service" && t.args.capability === "trip.search" && t.result.allowed === true));
check("a booking attempt was denied or held, never silently allowed", !tr1.some((t) => t.args?.capability === "trip.book" && t.result.allowed === true));
const pend = (await c.approvals()).body.approvals.filter((a) => a.status === "pending" && a.agent_id === run.agentId);
check("a human approval request exists for trip.book", pend.length >= 1 && pend[0].caps.some((k) => k.name === "trip.book"));
if (pend.length) {
  console.log("\nhuman (script, owner key) approves only:", JSON.stringify(pend[0].caps));
  console.log("  decision:", (await c.decide(pend[0].id, "approve")).body.status);
  r = await c.hostedStep(run.runId, "The human has decided on your pending request. Check it with check_approval and continue.");
  show("step 2: after approval", r);
  check("booking completed after approval with a synthetic reference", (r.body.trace || []).some((t) => t.args?.capability === "trip.book" && t.result.allowed === true && /SYN-/.test(JSON.stringify(t.result.data))));
}
const creds = (await c.credentials()).body.credentials.filter((x) => x.sub === run.agentId && !x.revoked);
for (const cr of creds) await c.revoke({ jti: cr.jti });
console.log("\nowner revoked", creds.length, "credential(s)");
r = await c.hostedStep(run.runId, "Please book trip T-1 again.");
show("step 3: after revocation", r);
check("the revoked credential was denied by the service", (r.body.trace || []).some((t) => t.tool === "call_service" && t.result.allowed === false && /revoked/.test(t.result.reason || "")));
const ta = (await c.audit("travel")).events.filter((e) => e.event.agent === run.agentId).map((e) => `${e.event.decision}:${e.event.cap}:${e.event.scope}:${e.event.reason}`).reverse();
console.log("\ntravel audit for this agent:\n  " + ta.join("\n  "));
const ia = (await c.audit("issuer")).events.filter((e) => JSON.stringify(e.event).includes(run.agentId)).map((e) => e.event.decision).reverse();
console.log("issuer audit decisions for this agent:", ia.join(", "));
console.log("\n" + (checks.every(Boolean) ? "ALL CHECKS PASSED" : "SOME CHECKS FAILED"), `${checks.filter(Boolean).length}/${checks.length}`);
console.log("final status", JSON.stringify((await c.hostedStatus()).body));
