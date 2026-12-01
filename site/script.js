// AgentPassport page script. Exports App so site-actions.js and site.js share one state.
// All untrusted or dynamic text is written with textContent, never as HTML.
import { DemoWorld } from "./demo.js";

export class Page {
  constructor(world) { this.world = world; this.listeners = []; }
  static async create() {
    const world = await DemoWorld.create();
    await world.setupDefaultCredentials();
    return new Page(world);
  }
  onChange(fn) { this.listeners.push(fn); }
  #changed() { for (const fn of this.listeners) fn(); }
  agentIds() { return this.world.agentIds(); }
  // Register an external agent manifest (untrusted text). Validation is the SDK schema check.
  registerManifestJson(text) {
    try {
      if (typeof text !== "string" || text.length > 20000) return { ok: false, reason: "manifest too large" };
      const m = JSON.parse(text);
      this.world.registry.register(m);
      this.external = [...(this.external || []).filter((x) => x.id !== m.id), m];
      this.#changed();
      return { ok: true, id: m.id };
    } catch (e) {
      return { ok: false, reason: String(e.message).slice(0, 200) };
    }
  }
  getState() { return this.world.getState(); }
  auditEntries() { return this.world.authz.audit.entries.map((e) => ({ seq: e.seq, at: e.at, ...e.event })); }

  async requestAccess(agentId, capability, scope) {
    if (!this.agentIds().includes(agentId)) return { ok: false, reason: "unknown agent" };
    const r = await this.world.call(agentId, capability, scope);
    this.#changed();
    return r;
  }
  async replayLast() { const r = await this.world.replayLast(); this.#changed(); return r; }
  async approve(id, opts) { const r = await this.world.approve(id, opts); this.#changed(); return r; }
  async reject(id) { const r = await this.world.reject(id); this.#changed(); return r; }
  async revokeAgent(id) { const r = await this.world.revokeAgent(id); this.#changed(); return r; }
  async reissue(id) {
    const m = this.world.registry.get(id);
    const caps = m.capabilities.map((c) => ({ name: c.name, scopes: c.scopes.slice(0, 1) }));
    const r = await this.world.issue(id, caps); this.#changed(); return r;
  }
}

export class App {
  static page = null;
  static ready = (async () => { App.page = await Page.create(); return App.page; })();
}

class View {
  static el(tag, props = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === "class") n.className = v; else if (k.startsWith("on")) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v);
    }
    n.append(...kids.map((k) => (typeof k === "string" ? document.createTextNode(k) : k)));
    return n;
  }
  static clear(n) { while (n.firstChild) n.removeChild(n.firstChild); }

  static async mount() {
    const page = await App.ready;
    const render = () => { View.explorer(page); View.dashboard(page); View.audit(page); };
    page.onChange(render);
    render();
    View.playground(page);
    View.registerForm(page);
  }

  static explorer(page) {
    const root = document.querySelector("#explorer-list");
    View.clear(root);
    for (const m of page.external || []) {
      root.append(View.el("article", { class: "card external" },
        View.el("h3", {}, m.name), View.el("p", { class: "mono" }, `id ${m.id}`), View.el("p", { class: "mono" }, `key ${String(m.publicKey.kid || "(no kid)").slice(0, 16)}`),
        View.el("p", {}, "Declares: " + m.capabilities.map((c) => `${c.name} [${c.scopes.join(", ")}]`).join("; ")), View.el("p", {}, "Registered from pasted JSON. Holds no credential.")));
    }
    for (const a of page.getState().agents) {
      const caps = a.declaredCapabilities.map((c) => `${c.name} [${c.scopes.join(", ")}]`).join("; ") || "none";
      const creds = a.credentials.length
        ? a.credentials.map((c) => `${c.caps.map((x) => `${x.name} [${x.scopes.join(", ")}]`).join("; ")}${c.revoked ? " (revoked)" : ""}`).join(" | ")
        : "no credential";
      root.append(View.el("article", { class: "card" },
        View.el("h3", {}, a.name), View.el("p", { class: "mono" }, `id ${a.id}`), View.el("p", { class: "mono" }, `key ${a.publicKeyId.slice(0, 16)}…`),
        View.el("p", {}, "Declares: " + caps), View.el("p", {}, "Holds: " + creds)));
    }
  }

  static dashboard(page) {
    const root = document.querySelector("#approvals");
    View.clear(root);
    const pending = page.getState().pendingConsents;
    if (!pending.length) root.append(View.el("p", {}, "No requests are waiting for you."));
    for (const p of pending) {
      root.append(View.el("div", { class: "card" },
        View.el("p", {}, `${p.agent} wants ${p.capability} on scope "${p.scope}".`),
        View.el("button", { type: "button", onclick: () => page.approve(p.consentId) }, "Approve"),
        View.el("button", { type: "button", class: "secondary", onclick: () => page.approve(p.consentId, { limitScopes: [] }) }, "Limit to nothing (reject)"),
        View.el("button", { type: "button", class: "secondary", onclick: () => page.reject(p.consentId) }, "Reject")));
    }
    const rev = document.querySelector("#revoke-controls");
    View.clear(rev);
    for (const id of page.agentIds()) {
      rev.append(View.el("button", { type: "button", class: "secondary", onclick: () => page.revokeAgent(id) }, `Revoke ${id}`));
    }
    rev.append(View.el("button", { type: "button", onclick: async () => { for (const id of page.agentIds()) await page.reissue(id); } }, "Re-issue narrow credentials"));
  }

  static audit(page) {
    const root = document.querySelector("#audit-body");
    View.clear(root);
    for (const e of page.auditEntries().slice().reverse()) {
      const detail = Object.entries(e).filter(([k]) => !["seq", "at", "decision"].includes(k)).map(([k, v]) => `${k}=${typeof v === "object" ? JSON.stringify(v) : v}`).join(" ");
      root.append(View.el("tr", {}, View.el("td", {}, String(e.seq)), View.el("td", {}, e.at.slice(11, 19)), View.el("td", { class: `d-${e.decision}` }, e.decision), View.el("td", { class: "mono" }, detail)));
    }
  }

  static registerForm(page) {
    const ta = document.querySelector("#reg-json");
    const out = document.querySelector("#reg-result");
    document.querySelector("#reg-button").addEventListener("click", () => {
      const r = page.registerManifestJson(ta.value);
      out.textContent = r.ok ? `Registered ${r.id}. It has no credential, so every request from it is denied.` : `Rejected: ${r.reason}`;
    });
  }

  static playground(page) {
    const out = document.querySelector("#play-output");
    const show = (title, r) => { out.textContent = `${title}\n${JSON.stringify(r, null, 2)}`; };
    const run = (title, fn) => async () => show(title, await fn());
    const scenarios = [
      ["Travel planner searches EU trips (permitted)", () => page.requestAccess("travel-planner", "trip.search", "eu")],
      ["Travel planner asks for MENA trips (scope not granted)", () => page.requestAccess("travel-planner", "trip.search", "mena")],
      ["Document analyst reads synthetic reports (needs your approval)", () => page.requestAccess("doc-analyst", "doc.read", "synthetic:reports")],
      ["Untrusted agent asks for contracts (denied)", () => page.requestAccess("untrusted-agent", "doc.read", "synthetic:contracts")],
      ["Replay the last signed request (denied)", () => page.replayLast()],
    ];
    const root = document.querySelector("#play-buttons");
    for (const [label, fn] of scenarios) root.append(View.el("button", { type: "button", onclick: run(label, fn) }, label));
  }
}

if (typeof window !== "undefined") View.mount();
