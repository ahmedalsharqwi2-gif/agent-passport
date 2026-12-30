// AgentPassport page. Talks to the real issuer (this origin) and the two partner services (other origins).
// Every DOM write uses textContent or the h() helper, never innerHTML, so hostile text stays text.
import { AgentPassportClient, credentialClaims } from "./sdk/client.js";
import { SCENARIOS, runAll } from "./sdk/scenarios.js";
import { verifyAuditRows } from "./sdk/http.js";
import { validateManifest } from "./sdk/index.js";
import { ALL_CAPABILITIES } from "./sdk/catalog.js";
import { ISSUER, SERVICES } from "./config.js";

export const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) { if (k === "class") e.className = v; else if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else if (v !== false && v != null) e.setAttribute(k, v === true ? "" : v); }
  for (const kid of kids.flat()) if (kid != null && kid !== false) e.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return e;
};
const $ = (s) => document.querySelector(s);
const fmtTime = (iso) => String(iso).replace("T", " ").replace(/\.\d+Z$/, "Z");

class IdbKeyStore {
  constructor() { this.db = new Promise((res, rej) => { const r = indexedDB.open("agentpassport", 1); r.onupgradeneeded = () => r.result.createObjectStore("kv"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
  async #run(mode, fn) { const db = await this.db; return new Promise((res, rej) => { const tx = db.transaction("kv", mode); const out = fn(tx.objectStore("kv")); tx.oncomplete = () => res(out.result); tx.onerror = () => rej(tx.error); }); }
  get(k) { return this.#run("readonly", (s) => s.get(k)); }
  put(k, v) { return this.#run("readwrite", (s) => s.put(v, k)); }
  delete(k) { return this.#run("readwrite", (s) => s.delete(k)); }
  keys() { return this.#run("readonly", (s) => s.getAllKeys()); }
}

// The three demo agents. "grants" is the owner's own policy: what this browser's owner is willing to request for the agent.
export const AGENTS = [
  { id: "travel-planner", name: "Travel planner", service: "travel", blurb: "Searches trips. Allowed to ask for EU trips only.", declared: [{ name: "trip.search", scopes: ["eu", "mena"] }], grants: { "trip.search": ["eu"] } },
  { id: "doc-analyst", name: "Document analyst", service: "documents", blurb: "Reads and analyzes synthetic reports. The contracts need human approval.", declared: [{ name: "doc.read", scopes: ["synthetic:reports", "synthetic:contracts"] }, { name: "doc.analyze", scopes: ["synthetic:reports"] }], grants: { "doc.read": ["synthetic:reports", "synthetic:contracts"], "doc.analyze": ["synthetic:reports"] } },
  { id: "untrusted-agent", name: "Untrusted agent", service: "documents", blurb: "No grants. It tries anyway, and the service refuses.", declared: [{ name: "doc.read", scopes: ["synthetic:reports", "synthetic:contracts"] }], grants: {} },
];

export class App {
  static ready = null;
  static page = null;
}

class Page {
  constructor(client, store) { this.c = client; this.store = store; this.last = null; this.listeners = new Set(); }
  onChange(fn) { this.listeners.add(fn); }
  changed() { for (const fn of this.listeners) fn(); }

  async cached(agentId, service, cap, scope) {
    const rec = await this.store.get(`cred:${agentId}`);
    if (!rec || rec.service !== service) return null;
    const cl = credentialClaims(rec.credential);
    if (!cl || cl.exp * 1000 < Date.now() + 10000) return null;
    return (cl.caps || []).some((c) => c.name === cap && c.scopes.includes(scope)) ? rec : null;
  }

  // One agent action: reuse or request a credential (owner policy), then call the service, which decides.
  async requestAccess(agentId, capability, scope) {
    const a = AGENTS.find((x) => x.id === agentId);
    if (!a) return { ok: false, reason: "unknown agent" };
    const def = ALL_CAPABILITIES[capability];
    if (!def || !def.scopes.includes(scope)) return this.finish({ agentId, capability, scope, outcome: "denied", reason: "this capability or scope does not exist on any registered service", http: 0, steps: [] });
    const service = a.service;
    let rec = await this.cached(agentId, service, capability, scope);
    if (!rec) {
      if (!(a.grants[capability] || []).includes(scope)) {
        // The owner's policy grants nothing: the agent tries with no credential, and the service refuses.
        const r = await this.c.fetch(`${SERVICES[service]}/api/invoke`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ capability, scope, params: {} }) });
        const body = await r.json().catch(() => ({}));
        return this.finish({ agentId, capability, scope, outcome: "denied", reason: `no credential: owner policy grants this agent nothing here; the ${service} service answered ${r.status}: ${body.reason || body.error}`, http: r.status, steps: body.steps || [], service });
      }
      const caps = [{ name: capability, scopes: [scope] }];
      const iss = await this.c.requestCredential(agentId, service, caps);
      if (iss.body.status === "pending_approval") {
        await this.store.put(`pending:${iss.body.approvalId}`, { agentId, service });
        return this.finish({ agentId, capability, scope, outcome: "waiting", reason: "This scope needs a human. Approve or reject it in the Approvals section.", approvalId: iss.body.approvalId, http: 202, steps: [] });
      }
      if (iss.body.status !== "issued") return this.finish({ agentId, capability, scope, outcome: "denied", reason: "issuer refused: " + (iss.body.reason || iss.body.error), http: iss.status, steps: [] });
      rec = { service, credential: iss.body.credential, jti: iss.body.jti };
      await this.store.put(`cred:${agentId}`, rec);
    }
    const r = await this.c.invoke({ agentId, service, capability, scope, credential: rec.credential });
    return this.finish({ agentId, capability, scope, outcome: r.body.allowed ? "allowed" : "denied", reason: r.body.reason, http: r.status, steps: r.body.steps || [], data: r.body.data, service, origin: r.origin });
  }
  async finish(res) { this.last = res; this.changed(); return { ok: true, ...res }; }

  // After the human approves, the agent claims its credential (bound to its own key) and stores it.
  async claimApproved() {
    const { body } = await this.c.approvals();
    for (const ap of body.approvals || []) {
      const pend = await this.store.get(`pending:${ap.id}`);
      if (pend && ap.status === "approved") {
        const cl = await this.c.claim(pend.agentId, ap.id);
        if (cl.body.status === "issued") { await this.store.put(`cred:${pend.agentId}`, { service: pend.service, credential: cl.body.credential, jti: cl.body.jti }); await this.store.delete(`pending:${ap.id}`); }
      }
      if (pend && ["rejected", "claimed"].includes(ap.status)) await this.store.delete(`pending:${ap.id}`);
    }
  }

  async getState() {
    const [approvals, creds] = await Promise.all([this.c.approvals(), this.c.credentials()]);
    const agents = await Promise.all(AGENTS.map(async (a) => ({
      id: a.id, name: a.name, service: a.service, publicKeyId: (await this.c.agent(a.id)).kid, declaredCapabilities: a.declared,
      credentials: (creds.body.credentials || []).filter((x) => x.sub === a.id).map((x) => ({ jti: x.jti, audience: x.aud, capabilities: x.caps, expires: new Date(x.exp * 1000).toISOString(), revoked: x.revoked })),
    })));
    return {
      gateway: "AgentPassport issuer plus two independent services that each verify requests on their own origin",
      note: "The assistant cannot approve, reject, issue or revoke. Those are done by the human on this page.",
      services: [{ name: "Passport Travel", link: SERVICES.travel }, { name: "Passport Documents", link: SERVICES.documents }],
      agents, pendingApprovals: (approvals.body.approvals || []).filter((x) => x.status === "pending").map((x) => ({ id: x.id, agent: x.agent_id, audience: x.audience, capabilities: x.caps })),
      lastResult: this.last ? { agent: this.last.agentId, capability: this.last.capability, scope: this.last.scope, outcome: this.last.outcome, reason: this.last.reason } : null,
    };
  }
}

// ---------- views ----------
const SCEN = /^sc\d+-/; // playground scenario agents are throwaway, so they are not listed on the dashboard
const badge = (ok, t) => h("span", { class: "badge " + (ok ? "ok" : "bad") }, t);

function stepsList(steps) {
  return h("ol", { class: "steps-list" }, (steps || []).map((s) => h("li", { class: s.ok ? "ok" : "bad" }, h("strong", {}, (s.ok ? "✓ " : "✗ ") + s.step), s.detail ? " — " + s.detail : "")));
}

async function checkHealth() {
  const el = $("#health"); el.replaceChildren();
  const names = [["Issuer", ISSUER], ["Passport Travel", SERVICES.travel], ["Passport Documents", SERVICES.documents]];
  const pills = new Map(names.map(([name]) => { const pill = h("span", { class: "pill" }, name + ": checking"); el.append(pill); return [name, pill]; }));
  const set = (name, ok, text) => { const pill = pills.get(name); if (!pill) return; pill.textContent = `${name}: ${text}`; pill.className = "pill " + (ok ? "ok" : "bad"); };
  // One same-origin request. The page must not reach a partner origin before the visitor
  // agrees to contact it, so the issuer checks the services and this reads its answer.
  try {
    const r = await fetch(ISSUER + "/api/health", { cache: "no-store" });
    const body = await r.json();
    set("Issuer", r.ok, r.ok ? "online" : "HTTP " + r.status);
    for (const s of body.services || []) {
      const name = s.origin === SERVICES.travel ? "Passport Travel" : s.origin === SERVICES.documents ? "Passport Documents" : String(s.origin);
      set(name, !!s.ok, s.status);
    }
  } catch { for (const name of pills.keys()) set(name, false, "status unavailable"); }
}

function renderAgents(page) {
  const box = $("#explorer-list"); box.replaceChildren();
  for (const a of AGENTS) {
    const out = h("div", { class: "agent-out", "aria-live": "polite" });
    const btns = [];
    for (const d of a.declared) for (const s of d.scopes) btns.push(h("button", { class: "secondary small", type: "button", onclick: async () => { out.textContent = "Running…"; const r = await page.requestAccess(a.id, d.name, s); out.replaceChildren(...[badge(r.outcome === "allowed", r.outcome.toUpperCase()), " " + r.reason, r.data ? h("pre", { class: "mini" }, JSON.stringify(r.data, null, 1).slice(0, 600)) : null].filter(Boolean)); } }, `${d.name} · ${s}`));
    const kid = h("code", { class: "mono" }, "…"); page.c.agent(a.id).then((k) => { kid.textContent = k.kid; });
    box.append(h("article", { class: "card" }, h("h3", {}, a.name), h("p", {}, a.blurb), h("p", { class: "mono" }, "Key id (non-extractable key in IndexedDB): ", kid), h("p", { class: "label" }, "Make this agent ask:"), h("div", { class: "row wrap" }, btns), out));
  }
}

function renderPlayground(page) {
  const list = $("#scenarios"); list.replaceChildren();
  const results = new Map();
  const nowLine = $("#play-now");
  // Which scenario is running, by name: the line under the button and the row itself both say it.
  const setNow = (text) => { if (!nowLine) return; nowLine.textContent = text || ""; nowLine.hidden = !text; };
  const setRowState = (id, running) => {
    const row = document.getElementById(`sc-${id}-row`); if (!row) return;
    row.classList.toggle("running", running);
    const pill = row.querySelector(".run-state");
    if (pill) { pill.textContent = running ? "running…" : ""; pill.hidden = !running; }
  };
  const draw = (s) => {
    const r = results.get(s.id), slot = $(`#sc-${s.id}-out`); slot.replaceChildren();
    if (!r) return;
    slot.append(...[badge(r.pass, r.pass ? "PASS" : "FAIL"), ` HTTP ${r.http ?? "-"} · ${r.reason || ""}`, r.origin ? h("p", { class: "mono" }, "Answered by " + r.origin) : null, r.steps?.length ? stepsList(r.steps) : null].filter(Boolean));
  };
  const runOne = async (s) => {
    setNow(`Running scenario ${SCENARIOS.indexOf(s) + 1} of ${SCENARIOS.length}: ${s.title}`);
    setRowState(s.id, true);
    try { const [r] = await runAll(page.c, [s.id]); results.set(s.id, r); draw(s); }
    finally { setRowState(s.id, false); setNow(""); page.changed(); }
  };
  for (const s of SCENARIOS) {
    list.append(h("li", { class: "scenario", id: `sc-${s.id}-row` }, h("div", { class: "sc-head" }, h("strong", {}, `${s.id}. ${s.title}`), h("span", { class: "run-state", hidden: true }, ""), h("button", { class: "small", type: "button", onclick: (e) => { const b = e.target; b.disabled = true; runOne(s).finally(() => { b.disabled = false; }); } }, "Run")), h("p", { class: "expect" }, "Expected: " + s.expect), h("div", { id: `sc-${s.id}-out`, class: "sc-out", "aria-live": "polite" })));
  }
  $("#run-all").onclick = async (e) => {
    e.target.disabled = true; const sum = $("#play-summary"); sum.textContent = `Running ${SCENARIOS.length} scenarios against live services…`;
    const bar = $("#play-progress");
    if (bar) { bar.hidden = false; bar.max = SCENARIOS.length; bar.value = 0; }
    const res = await runAll(page.c, null, (p) => {
      if (p.phase === "start") { setNow(`Running scenario ${p.index} of ${p.total}: ${p.title}`); setRowState(p.id, true); if (bar) bar.value = p.index - 1; }
      else { setRowState(p.id, false); if (bar) bar.value = p.index; }
    });
    for (const r of res) results.set(r.id, r); for (const s of SCENARIOS) draw(s);
    setNow("");
    const pass = res.filter((r) => r.pass).length; sum.replaceChildren(badge(pass === SCENARIOS.length, `${pass} of ${SCENARIOS.length} as expected`), " Scenarios 8 and 9 use a scripted owner decision made with this browser's owner key. Real human approval is in the Approvals section.");
    e.target.disabled = false; page.changed();
  };
}

async function renderApprovals(page) {
  const box = $("#approvals"), cbox = $("#credentials");
  const [ap, cr] = await Promise.all([page.c.approvals(), page.c.credentials()]);
  box.replaceChildren();
  const pending = (ap.body.approvals || []).filter((x) => x.status === "pending" && !SCEN.test(x.agent_id));
  if (!pending.length) box.append(h("p", { class: "note" }, "Nothing is waiting. Ask the Document analyst for synthetic:contracts to create a request."));
  for (const x of pending) {
    const checks = x.caps.flatMap((c) => c.scopes.map((s) => ({ key: `${c.name}:${s}`, label: `${c.name} on ${s}` })));
    const boxes = checks.map((c) => h("label", { class: "check" }, h("input", { type: "checkbox", checked: true, "data-k": c.key }), " " + c.label));
    box.append(h("article", { class: "card pending" }, h("h3", {}, "Approval needed"), h("p", {}, `Agent ${x.agent_id} asks ${x.audience} for:`), h("div", {}, boxes), h("p", { class: "note" }, "You can only narrow the request by unchecking scopes."),
      h("div", { class: "row" }, h("button", { type: "button", onclick: async () => { const limit = [...document.querySelectorAll(`input[data-k]`)].filter((i) => boxes.some((b) => b.contains(i)) && i.checked).map((i) => i.dataset.k); await page.c.decide(x.id, "approve", limit); await page.claimApproved(); page.changed(); } }, "Approve"), h("button", { type: "button", class: "danger", onclick: async () => { await page.c.decide(x.id, "reject"); await page.claimApproved(); page.changed(); } }, "Reject"))));
  }
  const done = (ap.body.approvals || []).filter((x) => x.status !== "pending").slice(0, 5);
  if (done.length) box.append(h("p", { class: "note" }, "Recent decisions: " + done.map((x) => `${x.agent_id} ${x.status}`).join(", ")));
  cbox.replaceChildren();
  const rows = (cr.body.credentials || []).filter((x) => !SCEN.test(x.sub)).slice(0, 15);
  if (!rows.length) cbox.append(h("p", { class: "note" }, "No credentials yet."));
  else cbox.append(h("div", { class: "scroll" }, h("table", {}, h("thead", {}, h("tr", {}, ["Agent", "Audience", "Capabilities", "Expires (UTC)", "State", ""].map((t) => h("th", {}, t)))), h("tbody", {}, rows.map((c) => h("tr", {}, h("td", {}, c.sub), h("td", { class: "mono" }, c.aud), h("td", {}, c.caps.map((k) => `${k.name}: ${k.scopes.join(", ")}`).join("; ")), h("td", {}, fmtTime(new Date(c.exp * 1000).toISOString())), h("td", {}, c.revoked ? badge(false, "revoked") : (c.exp * 1000 < Date.now() ? badge(false, "expired") : badge(true, "active"))), h("td", {}, c.revoked ? "" : h("button", { class: "small danger", type: "button", onclick: async () => { await page.c.revoke({ jti: c.jti }); page.changed(); } }, "Revoke"))))))));
}

// ---- Team and roles: the business owner, and the operators who configure the owner's agents ----
const TEAM_CHECK_ID = "ops-check";
const SCEN_MEMBER = /^op-[a-z0-9]+-1[456]$/; // playground scenario operators are throwaway, so they are not listed
const SENSITIVE_CEILING = [{ name: "doc.read", scopes: ["synthetic:contracts"] }];
const capsText = (caps) => (caps || []).map((c) => `${c.name} on ${c.scopes.join(", ")}`).join("; ") || "nothing";

async function renderTeam(page) {
  const list = $("#team-list"), out = $("#team-out"), checksOut = $("#team-checks-out");
  const draw = async () => {
    const t = await page.c.team().catch(() => ({ status: 0, body: {} }));
    const members = (t.body.members || []).filter((m) => !SCEN_MEMBER.test(m.id));
    list.replaceChildren();
    if (!members.length) { list.append(h("p", { class: "note" }, "No operators yet. This browser holds the business owner key.")); return; }
    list.append(h("div", { class: "scroll" }, h("table", {}, h("thead", {}, h("tr", {}, ["Member", "Role", "Ceiling", "Added (UTC)"].map((x) => h("th", {}, x)))), h("tbody", {}, members.map((m) => h("tr", {}, h("td", {}, m.id), h("td", {}, m.role), h("td", {}, m.ceilingText || capsText(m.ceiling)), h("td", {}, fmtTime(m.created))))))));
  };
  const box = $("#team-ceiling");
  if (!box.dataset.ready) {
    box.append(...Object.entries(ALL_CAPABILITIES).flatMap(([name, def]) => def.scopes.map((scope) => h("label", { class: "check" }, h("input", { type: "checkbox", "data-cap": name, "data-scope": scope }), ` ${name} on ${scope}`))));
    box.dataset.ready = "1";
  }
  const ceilingOf = () => {
    const m = new Map();
    for (const i of document.querySelectorAll("#team-ceiling input:checked")) { if (!m.has(i.dataset.cap)) m.set(i.dataset.cap, []); m.get(i.dataset.cap).push(i.dataset.scope); }
    return [...m].map(([name, scopes]) => ({ name, scopes }));
  };
  $("#team-form").onsubmit = async (e) => {
    e.preventDefault();
    const id = $("#team-id").value.trim(), ceiling = ceilingOf();
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) { out.textContent = "Member id: 8 to 64 letters, digits, - or _."; return; }
    if (!ceiling.length) { out.textContent = "Pick at least one scope for this operator's ceiling."; return; }
    const r = await page.c.addMember(id, ceiling);
    out.textContent = r.status < 300 ? `Operator ${id} can configure: ${capsText(ceiling)}. Anything else is refused by the issuer.` : `Refused (HTTP ${r.status}): ${r.body.reason || r.body.error}`;
    await draw();
  };
  // The three checks the separation rests on, run live against the issuer with a key from this tab.
  $("#team-checks").onclick = async (e) => {
    e.target.disabled = true;
    checksOut.replaceChildren(h("li", {}, "Running three checks against the issuer…"));
    const steps = [];
    try {
      const add = await page.c.addMember(TEAM_CHECK_ID, SENSITIVE_CEILING);
      steps.push({ step: `owner added operator ${TEAM_CHECK_ID} with ceiling doc.read on synthetic:contracts`, ok: add.status === 201 || add.status === 200 });
      const agentId = `team-check-${Math.random().toString(36).slice(2, 8)}`;
      const above = await page.c.operatorCredential(TEAM_CHECK_ID, agentId, "documents", [{ name: "doc.read", scopes: ["synthetic:reports"] }]);
      steps.push({ step: `operator asked for doc.read on synthetic:reports, above its ceiling: HTTP ${above.status} ${above.body.error || ""}`, ok: above.status === 403 && above.body.error === "outside_ceiling" });
      const req = await page.c.operatorCredential(TEAM_CHECK_ID, agentId, "documents", SENSITIVE_CEILING);
      steps.push({ step: `operator asked for the contracts, inside its ceiling: HTTP ${req.status} ${req.body.status || req.body.error || ""}`, ok: req.status === 202 });
      const decide = await page.c.operatorDecide(TEAM_CHECK_ID, req.body.approvalId, "approve");
      steps.push({ step: `operator tried to approve its own request: HTTP ${decide.status} ${decide.body.error || ""}`, ok: decide.status === 403 && decide.body.error === "owner_only" });
      const other = await page.c.member("ops-second");
      const team = await page.c.operatorTeam(TEAM_CHECK_ID, { memberId: "ops-second", memberJwk: other.jwk, ceiling: [{ name: "trip.book", scopes: ["T-1"] }] });
      steps.push({ step: `operator tried to add another member: HTTP ${team.status} ${team.body.error || ""}`, ok: team.status === 403 && team.body.error === "owner_only" });
      const rejected = await page.c.decide(req.body.approvalId, "reject");
      steps.push({ step: `owner rejected the pending request so the dashboard stays clean: HTTP ${rejected.status} ${rejected.body.status || ""}`, ok: rejected.status === 200 });
    } catch (err) { steps.push({ step: "check failed: " + String(err.message).slice(0, 160), ok: false }); }
    checksOut.replaceChildren(...steps.map((s) => h("li", { class: s.ok ? "ok" : "bad" }, h("strong", {}, (s.ok ? "✓ " : "✗ ") + s.step))));
    e.target.disabled = false;
    page.changed();
  };
  await draw();
  page.onChange(() => draw().catch(() => {}));
}

let auditData = {};
async function renderAudit(page) {
  const src = $("#audit-source").value;
  const { events } = await page.c.audit(src);
  auditData[src] = events;
  const body = $("#audit-body"); body.replaceChildren();
  for (const e of events.slice(0, 30)) body.append(h("tr", {}, h("td", {}, e.seq), h("td", {}, fmtTime(e.ts)), h("td", { class: "d-" + e.event.decision }, e.event.decision), h("td", { class: "mono" }, [e.event.reason, e.event.cap, e.event.scope, e.event.agent, e.event.aud].filter(Boolean).join(" | ")), h("td", { class: "mono" }, e.hash.slice(0, 10))));
  if (!events.length) body.append(h("tr", {}, h("td", { colspan: 5 }, "No entries yet.")));
}
async function exportAudit(page) {
  const out = { exportedAt: new Date().toISOString(), note: "Hash-chained rows. A chain exposes edits made after an export. It is not tamper-proof: the operator of the database could rewrite rows before you export.", sources: {} };
  for (const s of ["issuer", "travel", "documents"]) out.sources[s] = (await page.c.audit(s)).events.slice().reverse();
  return out;
}
async function verifyExport(obj) {
  const res = [];
  for (const [s, rows] of Object.entries(obj.sources || {})) { const v = await verifyAuditRows(s, rows); res.push(`${s}: ${rows.length} rows, ${v.ok ? "chain intact" : "chain BROKEN at #" + v.brokenAt}`); }
  return res;
}


async function renderRealAgent(page) {
  const st = $("#ra-status"), log = $("#ra-log");
  const info = await page.c.hostedStatus().catch(() => ({ status: 0, body: {} }));
  if (info.status !== 200 || !info.body.modelReady) { st.textContent = "The real-model agent is not available on this deployment right now (no model key configured or the service is unreachable). Everything else on the page works."; $("#ra-start").disabled = true; return; }
  st.textContent = `Real language model. Model calls today: ${info.body.callsToday} of ${info.body.dailyCap} (shared cap, per-run cap ${info.body.perRunCap}).` + (info.body.callsToday >= info.body.dailyCap ? " The free daily quota is used up. Use your own model key in the assistant below (Bring your own key); the key stays in your browser and is never sent to or stored by this site." : "");
  let runId = (await page.store.get("hostedRun")) || null;
  const draw = async () => {
    log.replaceChildren();
    if (!runId) return;
    const r = await page.c.hostedRun(runId);
    if (r.status !== 200) { await page.store.delete("hostedRun"); runId = null; $("#ra-run").hidden = true; return; }
    $("#ra-run").hidden = false;
    const trace = r.body.trace;
    for (const [mi, m] of r.body.messages.entries()) {
      if (m.role === "user") { log.append(h("p", { class: "ra-user" }, h("strong", {}, "You: "), m.text)); continue; }
      for (const t of trace.filter((x) => x.at === mi)) log.append(h("details", { class: "ra-tool" }, h("summary", {}, `${t.tool}(${Object.entries(t.args || {}).map(([k, v]) => `${k}: ${v}`).join(", ")}) → ${t.result.allowed === true ? "ALLOWED" : t.result.allowed === false ? "DENIED" : (t.result.status || (t.result.ok ? "ok" : "error"))}`), h("pre", { class: "mono" }, JSON.stringify(t.result, null, 2))));
      log.append(h("p", { class: "ra-agent" }, h("strong", {}, "Live AI Agent: "), m.text));
    }
    log.scrollTop = log.scrollHeight;
    const pend = r.body.pending || [];
    $("#ra-continue").hidden = !pend.length;
  };
  const send = async (text) => {
    $("#ra-send").disabled = true; $("#ra-continue").disabled = true; st.textContent = "The agent is working…";
    const r = await page.c.hostedStep(runId, text);
    if (r.status !== 200) st.textContent = `The agent could not answer: ${r.body.reason || r.body.error || r.status}`;
    else st.textContent = `Real language model. Calls in this run: ${r.body.calls}.`;
    $("#ra-send").disabled = false; $("#ra-continue").disabled = false;
    await draw(); page.changed();
  };
  $("#ra-start").onclick = async () => {
    const r = await page.c.hostedStart();
    if (r.status !== 201) { st.textContent = `Could not start: ${r.body.reason || r.body.error}`; return; }
    runId = r.body.runId; await page.store.put("hostedRun", runId); await draw(); page.changed();
  };
  $("#ra-form").onsubmit = (e) => { e.preventDefault(); const v = $("#ra-msg").value.trim(); if (v && runId) send(v); };
  $("#ra-continue").onclick = () => runId && send("The human has decided on your pending request. Check it with check_approval and continue.");
  page.onChange(() => { if (runId) draw().catch(() => {}); });
  await draw();
}

function theme() {
  const root = document.documentElement, saved = localStorage.getItem("ap-theme");
  root.dataset.theme = saved || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
  $("#theme").onclick = () => { root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark"; localStorage.setItem("ap-theme", root.dataset.theme); };
}

async function boot() {
  theme();
  const store = new IdbKeyStore();
  const client = await new AgentPassportClient({ issuer: ISSUER, services: SERVICES, store }).init();
  const page = new Page(client, store);
  App.page = page;
  checkHealth();
  renderAgents(page); renderPlayground(page); renderTeam(page).catch((e) => console.error(e)); renderRealAgent(page).catch((e) => console.error(e));
  const refresh = async () => { await page.claimApproved().catch(() => {}); await Promise.all([renderApprovals(page), renderAudit(page)]); };
  page.onChange(refresh);
  $("#audit-source").onchange = () => renderAudit(page);
  $("#export-audit").onclick = async () => { const o = await exportAudit(page); const url = URL.createObjectURL(new Blob([JSON.stringify(o, null, 2)], { type: "application/json" })); const a = h("a", { href: url, download: "agentpassport-audit.json" }); document.body.append(a); a.click(); a.remove(); URL.revokeObjectURL(url); };
  $("#verify-audit").onclick = async () => { const o = await exportAudit(page); $("#verify-out").textContent = (await verifyExport(o)).join(" · "); };
  $("#tamper-audit").onclick = async () => { const o = await exportAudit(page); const rows = o.sources.issuer; if (rows.length > 1) rows[1] = { ...rows[1], event: { ...rows[1].event, decision: "allow", reason: "edited by hand" } }; $("#verify-out").textContent = "Edited copy of the issuer chain → " + (await verifyExport({ sources: { issuer: rows } })).join(" · "); };
  $("#verify-file").onchange = async (e) => { const f = e.target.files[0]; if (!f) return; try { $("#verify-out").textContent = (await verifyExport(JSON.parse(await f.text()))).join(" · "); } catch { $("#verify-out").textContent = "Not a valid export file."; } };
  $("#reset-data").onclick = async () => { if (!confirm("Delete this browser's owner key, agent keys and cached credentials? Server-side audit rows stay.")) return; for (const k of await store.keys()) await store.delete(k); location.reload(); };
  $("#reg-button").onclick = () => { const out = $("#reg-result"); try { const m = JSON.parse($("#reg-json").value); validateManifest(m); out.textContent = `Valid manifest for "${m.id}". Registering grants nothing: credentials come only from the issuer after the owner asks.`; out.className = "ok-text"; } catch (e) { out.textContent = String(e.message).slice(0, 200); out.className = "bad-text"; } };
  $("#session-id").textContent = client.owner.sessionId;
  await refresh();
  return page;
}

App.ready = boot().catch((e) => { console.error(e); const s = $("#boot-error"); if (s) { s.hidden = false; s.textContent = "Could not start: " + e.message; } });
