// Drives the whole flow against the running issuer and service: denied, issued, allowed, human approval, revocation, audit verification, error handling.
import { AgentPassportClient, MemoryKeyStore } from "agent-passport/client";
import { verifyAuditRows } from "agent-passport/http";
import { ISSUER, SERVICE } from "./config.mjs";

const c = await new AgentPassportClient({ issuer: ISSUER, services: { notes: SERVICE }, store: new MemoryKeyStore() }).init();
const say = (label, r) => console.log(label.padEnd(44), r.status, r.body.allowed === undefined ? JSON.stringify(r.body).slice(0, 90) : (r.body.allowed ? "ALLOWED" : "DENIED: " + r.body.reason));
const ask = async (scope) => (await c.requestCredential("agent-1", "notes", [{ name: "note.read", scopes: [scope] }]));

say("no credential at all", await c.invoke({ agentId: "agent-1", service: "notes", capability: "note.read", scope: "public", credential: "" }));
const pub = await ask("public"); const cred = pub.body.credential;
say("public scope after the issuer issued it", await c.invoke({ agentId: "agent-1", service: "notes", capability: "note.read", scope: "public", credential: cred }));
say("private scope with the public credential", await c.invoke({ agentId: "agent-1", service: "notes", capability: "note.read", scope: "private", credential: cred }));
const priv = await ask("private"); console.log("private scope request".padEnd(44), priv.status, priv.body.status);
await c.decide(priv.body.approvalId, "approve");                                // the human decision (owner key)
const claimed = await c.claim("agent-1", priv.body.approvalId);
say("private scope after the human approved", await c.invoke({ agentId: "agent-1", service: "notes", capability: "note.read", scope: "private", credential: claimed.body.credential }));
say("same signed request replayed", await c.invoke({ agentId: "agent-1", service: "notes", capability: "note.read", scope: "public", credential: cred, jti: "fixed-id-0001" }).then(() => c.invoke({ agentId: "agent-1", service: "notes", capability: "note.read", scope: "public", credential: cred, jti: "fixed-id-0001" })));
await c.revoke({ jti: claimed.body.jti });                                       // revocation handling
say("private scope after revocation", await c.invoke({ agentId: "agent-1", service: "notes", capability: "note.read", scope: "private", credential: claimed.body.credential }));
const audit = await c.audit("notes"); const v = await verifyAuditRows("notes", audit.events);
console.log("audit chain:", audit.events.length, "rows,", v.ok ? "intact" : "BROKEN at " + v.brokenAt);
