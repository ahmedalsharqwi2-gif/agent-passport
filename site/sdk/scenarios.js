// The 16 guided playground scenarios. Each one makes real signed HTTP calls to the issuer and the partner services.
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
  { id: 14, title: "Owner approves a request raised by an operator", expect: "The operator configures an agent inside its ceiling; its contracts request waits, the operator cannot approve it, the owner does, and the read is allowed", async run(c, n) {
    const memberId = `op-${n}-14`, ceiling = SENS;
    const add = await c.addMember(memberId, ceiling);
    const steps = [{ step: `owner added operator ${memberId} with ceiling doc.read on synthetic:contracts`, ok: add.status === 201 }];
    const req = await c.operatorCredential(memberId, `sc14-${n}`, "documents", SENS);
    steps.push({ step: `operator asked for doc.read on synthetic:contracts (inside its ceiling): HTTP ${req.status} ${req.body.status || req.body.error}`, ok: req.status === 202 && req.body.status === "pending_approval" });
    const refused = await c.operatorDecide(memberId, req.body.approvalId, "approve");
    steps.push({ step: `operator tried to approve its own request: HTTP ${refused.status} ${refused.body.error || ""}`, ok: refused.status === 403 && refused.body.error === "owner_only" });
    const approved = await c.decide(req.body.approvalId, "approve");
    steps.push({ step: "owner approved the same request", ok: approved.status === 200 && approved.body.status === "approved" });
    const cl = await c.claim(`sc14-${n}`, req.body.approvalId);
    const out = pick(await c.invoke({ agentId: `sc14-${n}`, service: "documents", capability: "doc.read", scope: "synthetic:contracts", credential: cl.body.credential }));
    steps.push(...(out.steps || []));
    const appr = credentialClaims(cl.body.credential)?.appr;
    steps.push({ step: `credential carries the owner's approval claim ${appr?.id || "(missing)"}`, ok: !!appr });
    return { ...out, approvalId: req.body.approvalId, approvalClaim: appr?.id, steps, pass: add.status === 201 && req.status === 202 && refused.status === 403 && approved.status === 200 && out.http === 200 && !!appr };
  } },
  { id: 15, title: "Operator tries to approve a sensitive request", expect: "Denied 403 owner_only: only the business owner signs off. The request stays pending and no credential is issued", async run(c, n) {
    const memberId = `op-${n}-15`;
    const add = await c.addMember(memberId, SENS);
    const req = await c.operatorCredential(memberId, `sc15-${n}`, "documents", SENS);
    const steps = [
      { step: `owner added operator ${memberId}`, ok: add.status === 201 },
      { step: `operator raised the request: HTTP ${req.status} ${req.body.status || req.body.error}`, ok: req.status === 202 },
    ];
    const denied = await c.operatorDecide(memberId, req.body.approvalId, "approve");
    steps.push({ step: `operator approval attempt: HTTP ${denied.status} ${denied.body.error || ""} — ${denied.body.reason || ""}`, ok: denied.status === 403 && denied.body.error === "owner_only" });
    const still = await c.ownerRequest("GET", `/api/approvals/${req.body.approvalId}`);
    steps.push({ step: `request status after the attempt: ${still.body.status}`, ok: still.body.status === "pending" });
    const cl = await c.claim(`sc15-${n}`, req.body.approvalId);
    steps.push({ step: `agent claim before any owner decision: HTTP ${cl.status} ${cl.body.status || cl.body.error}`, ok: cl.status === 202 });
    await c.decide(req.body.approvalId, "reject"); // clean up so the dashboard has no stale request
    return { http: denied.status, allowed: false, reason: denied.body.reason || denied.body.error, approvalId: req.body.approvalId, steps, pass: denied.status === 403 && still.body.status === "pending" && cl.status === 202 };
  } },
  { id: 16, title: "Operator tries to widen its own permissions", expect: "All three refused: a scope outside the ceiling, a higher ceiling for itself, and adding another member", async run(c, n) {
    const memberId = `op-${n}-16`;
    const add = await c.addMember(memberId, TRAVEL);
    const a = await c.agent(`sc16-${n}`);
    const outside = await c.operatorCredential(memberId, `sc16-${n}`, "travel", [{ name: "trip.search", scopes: ["mena"] }]);
    const raise = await c.operatorTeam(memberId, { memberId, memberJwk: a.jwk, ceiling: [{ name: "trip.book", scopes: ["T-1"] }] });
    const otherId = `op-${n}-16b`;
    const other = await c.member(otherId);
    const addOther = await c.operatorTeam(memberId, { memberId: otherId, memberJwk: other.jwk, ceiling: [{ name: "trip.book", scopes: ["T-1"] }] });
    const steps = [
      { step: `owner added operator ${memberId} with ceiling trip.search on eu`, ok: add.status === 201 },
      { step: `scope outside the ceiling: HTTP ${outside.status} ${outside.body.error || ""}`, ok: outside.status === 403 && outside.body.error === "outside_ceiling" },
      { step: `raise its own ceiling: HTTP ${raise.status} ${raise.body.error || ""}`, ok: raise.status === 403 && raise.body.error === "owner_only" },
      { step: `add another member: HTTP ${addOther.status} ${addOther.body.error || ""}`, ok: addOther.status === 403 && addOther.body.error === "owner_only" },
    ];
    const team = await c.team();
    const me = (team.body.members || []).find((m) => m.id === memberId);
    const unchanged = !!me && JSON.stringify(me.ceiling) === JSON.stringify(TRAVEL) && !(team.body.members || []).some((m) => m.id === otherId);
    steps.push({ step: `owner's team after the attempts: ${(team.body.members || []).map((m) => m.id).join(", ")} — ${memberId} ceiling ${me ? me.ceilingText : "(missing)"}`, ok: unchanged });
    return { http: outside.status, allowed: false, reason: outside.body.reason || outside.body.error, steps, pass: add.status === 201 && outside.status === 403 && raise.status === 403 && addOther.status === 403 && unchanged };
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
