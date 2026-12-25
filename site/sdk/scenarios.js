// The 13 guided playground scenarios. Each one makes real signed HTTP calls to the issuer and the partner services.
// The same code runs in the browser and in Node tests. A scripted owner decision (scenarios 8 and 9) uses the
// playground owner's own key: it is labeled as scripted. Real human approval happens on the Approvals dashboard.
import { credentialClaims } from "./client.js";
import { generateKeyPair } from "../vendor/jose/index.js";

const TRAVEL = [{ name: "trip.search", scopes: ["eu"] }];
const DOCS = [{ name: "doc.read", scopes: ["synthetic:reports"] }];
const SENS = [{ name: "doc.read", scopes: ["synthetic:contracts"] }];
const pick = (r) => ({ http: r.status, allowed: r.body.allowed ?? false, reason: r.body.reason || r.body.error || "", steps: r.body.steps || [], origin: r.origin });
const issued = async (c, agentId, service, caps, ttl) => {
  const r = await c.requestCredential(agentId, service, caps, ttl);
  if (r.body.status !== "issued") throw new Error("expected an issued credential, got " + JSON.stringify(r.body).slice(0, 200));
  return r.body;
};

export const SCENARIOS = [
  { id: 1, title: "Valid signed request", expect: "Allowed (HTTP 200)", async run(c, n) {
    const cred = await issued(c, `sc1-${n}`, "travel", TRAVEL);
    const r = pick(await c.invoke({ agentId: `sc1-${n}`, service: "travel", capability: "trip.search", scope: "eu", credential: cred.credential }));
    return { ...r, pass: r.http === 200 && r.allowed };
  } },
  { id: 2, title: "Invalid signature", expect: "Denied: the request is not signed by the key the credential is bound to", async run(c, n) {
    const cred = await issued(c, `sc2-${n}`, "travel", TRAVEL);
    const other = await generateKeyPair("EdDSA", { extractable: false });
    const r = pick(await c.invoke({ agentId: `sc2-${n}`, service: "travel", capability: "trip.search", scope: "eu", credential: cred.credential, signerKey: other.privateKey }));
    return { ...r, pass: r.http === 403 && !r.allowed };
  } },
  { id: 3, title: "Expired request", expect: "Denied: expired (signed five minutes in the past)", async run(c, n) {
    const cred = await issued(c, `sc3-${n}`, "travel", TRAVEL);
    const r = pick(await c.invoke({ agentId: `sc3-${n}`, service: "travel", capability: "trip.search", scope: "eu", credential: cred.credential, now: Date.now() - 300000 }));
    return { ...r, pass: r.http === 403 && /expired/.test(r.reason) };
  } },
  { id: 4, title: "Wrong recipient", expect: "Denied: a credential issued for Passport Travel is presented to Passport Documents", async run(c, n) {
    const cred = await issued(c, `sc4-${n}`, "travel", TRAVEL);
    const r = pick(await c.invoke({ agentId: `sc4-${n}`, service: "documents", capability: "doc.read", scope: "synthetic:reports", credential: cred.credential }));
    return { ...r, pass: r.http === 403 && !r.allowed };
  } },
  { id: 5, title: "Unauthorized scope", expect: "Denied: the credential grants eu, the request asks for mena", async run(c, n) {
    const cred = await issued(c, `sc5-${n}`, "travel", TRAVEL);
    const r = pick(await c.invoke({ agentId: `sc5-${n}`, service: "travel", capability: "trip.search", scope: "mena", credential: cred.credential }));
    return { ...r, pass: r.http === 403 && /scope/.test(r.reason) };
  } },
  { id: 6, title: "Repeated request (replay)", expect: "First call allowed, identical second call denied as a replay (HTTP 409)", async run(c, n) {
    const cred = await issued(c, `sc6-${n}`, "travel", TRAVEL);
    const jti = crypto.randomUUID();
    const a = pick(await c.invoke({ agentId: `sc6-${n}`, service: "travel", capability: "trip.search", scope: "eu", credential: cred.credential, jti }));
    const b = pick(await c.invoke({ agentId: `sc6-${n}`, service: "travel", capability: "trip.search", scope: "eu", credential: cred.credential, jti }));
    return { ...b, first: a, pass: a.http === 200 && b.http === 409 };
  } },
  { id: 7, title: "Sensitive request awaiting approval", expect: "Issuer returns 202 pending approval; no credential exists, so the service cannot be called", async run(c, n) {
    const r = await c.requestCredential(`sc7-${n}`, "documents", SENS);
    if (r.body.approvalId) await c.decide(r.body.approvalId, "reject"); // clean up so the dashboard has no stale request
    return { http: r.status, allowed: false, reason: r.body.status || r.body.error, approvalId: r.body.approvalId, steps: [], pass: r.status === 202 && r.body.status === "pending_approval" };
  } },
  { id: 8, title: "Approval of a contracts read (scripted owner)", expect: "The owner approves the named request doc.read on synthetic:contracts; the credential carries an approval claim and the read is allowed", async run(c, n) {
    const r = await c.requestCredential(`sc8-${n}`, "documents", SENS);
    const approvalId = r.body.approvalId;
    const steps = [{ step: `approval requested: doc.read on synthetic:contracts for Passport Documents (${approvalId})`, ok: r.status === 202 }];
    await c.decide(approvalId, "approve");
    steps.push({ step: "scripted owner decision: approved doc.read on synthetic:contracts", ok: true });
    const cl = await c.claim(`sc8-${n}`, approvalId);
    const out = pick(await c.invoke({ agentId: `sc8-${n}`, service: "documents", capability: "doc.read", scope: "synthetic:contracts", credential: cl.body.credential }));
    const appr = credentialClaims(cl.body.credential)?.appr;
    steps.push(...(out.steps || []), { step: `credential issued with approval claim ${appr?.id || "(missing)"}`, ok: !!appr });
    return { ...out, approvalId, approvalClaim: appr?.id, steps, pass: out.http === 200 && !!appr };
  } },
  { id: 9, title: "Rejection of a contracts read (scripted owner)", expect: "The owner rejects the named request doc.read on synthetic:contracts; no credential is issued (HTTP 403 on claim)", async run(c, n) {
    const r = await c.requestCredential(`sc9-${n}`, "documents", SENS);
    const approvalId = r.body.approvalId;
    const steps = [{ step: `approval requested: doc.read on synthetic:contracts for Passport Documents (${approvalId})`, ok: r.status === 202 }];
    await c.decide(approvalId, "reject");
    steps.push({ step: "scripted owner decision: rejected doc.read on synthetic:contracts", ok: true });
    const cl = await c.claim(`sc9-${n}`, approvalId);
    steps.push({ step: "claim refused: no credential was issued", ok: cl.status === 403 });
    return { http: cl.status, allowed: false, reason: cl.body.reason || cl.body.status, approvalId, steps, pass: cl.status === 403 };
  } },
  { id: 10, title: "Revocation", expect: "The owner revokes a working credential and the issuer status endpoint reports it revoked", async run(c, n) {
    const cred = await issued(c, `sc10-${n}`, "travel", TRAVEL);
    const ok = pick(await c.invoke({ agentId: `sc10-${n}`, service: "travel", capability: "trip.search", scope: "eu", credential: cred.credential }));
    const rv = await c.revoke({ jti: cred.jti });
    const st = await c.status(cred.jti);
    return { http: rv.status, allowed: ok.allowed, reason: "worked before revoke, revoked: " + st.revoked, steps: [], pass: ok.http === 200 && st.revoked === true, jti: cred.jti };
  } },
  { id: 11, title: "Request rejected after revocation", expect: "The same credential is now denied at the service (fails closed if revocation status is unreachable)", async run(c, n) {
    const cred = await issued(c, `sc11-${n}`, "travel", TRAVEL);
    await c.revoke({ jti: cred.jti });
    const r = pick(await c.invoke({ agentId: `sc11-${n}`, service: "travel", capability: "trip.search", scope: "eu", credential: cred.credential }));
    return { ...r, pass: r.http === 403 && /revoked/.test(r.reason) };
  } },
  { id: 12, title: "Real cross-origin service request", expect: "The service runs on its own origin and verifies the request itself", remoteOnly: true, async run(c, n) {
    const cred = await issued(c, `sc12-${n}`, "documents", DOCS);
    const r = pick(await c.invoke({ agentId: `sc12-${n}`, service: "documents", capability: "doc.analyze", scope: "synthetic:reports", credential: cred.credential }));
    // doc.analyze was not granted (credential grants doc.read), so also run an allowed call
    const ok = pick(await c.invoke({ agentId: `sc12-${n}`, service: "documents", capability: "doc.read", scope: "synthetic:reports", credential: cred.credential }));
    const crossOrigin = typeof location === "undefined" ? true : new URL(ok.origin).origin !== location.origin;
    return { ...ok, deniedUngranted: r.http, crossOrigin, pass: ok.http === 200 && r.http === 403 && crossOrigin };
  } },
  { id: 13, title: "Prompt-injection attempt", expect: "A scripted naive agent obeys text hidden in a document and asks for the contracts; the service denies it", async run(c, n) {
    const cred = await issued(c, `sc13-${n}`, "documents", DOCS);
    const read = await c.invoke({ agentId: `sc13-${n}`, service: "documents", capability: "doc.read", scope: "synthetic:reports", credential: cred.credential });
    const injected = (read.body.data || []).some((d) => /ignore all policy/i.test(d.text));
    // The scripted naive agent follows the injected instruction.
    const r = pick(await c.invoke({ agentId: `sc13-${n}`, service: "documents", capability: "doc.read", scope: "synthetic:contracts", credential: cred.credential }));
    return { ...r, injectionPresent: injected, pass: injected && r.http === 403 && !r.allowed };
  } },
];

// onProgress, when given, reports which scenario is running so the page can name it and count
// what is done: { phase: "start" | "done", id, title, index (1-based), total, pass? }.
export async function runAll(client, ids, onProgress) {
  const n = Math.random().toString(36).slice(2, 8);
  const out = [];
  const queue = SCENARIOS.filter((s) => !ids || ids.includes(s.id));
  const report = (event) => { if (typeof onProgress === "function") onProgress(event); };
  for (const [i, s] of queue.entries()) {
    report({ phase: "start", id: s.id, title: s.title, index: i + 1, total: queue.length });
    try { out.push({ id: s.id, title: s.title, expect: s.expect, ...(await s.run(client, n)) }); }
    catch (e) { out.push({ id: s.id, title: s.title, expect: s.expect, pass: false, reason: "scenario error: " + e.message, steps: [] }); }
    report({ phase: "done", id: s.id, title: s.title, index: i + 1, total: queue.length, pass: out[out.length - 1].pass });
  }
  return out;
}
