// Passport Documents page. Reads this origin's own /api/info and /api/audit. Nothing is written from the page.
export class App {
  static page = {
    async getInfo() {
      const r = await fetch(new URL("api/info", document.baseURI));
      if (!r.ok) return { ok: false, reason: "service info unavailable (HTTP " + r.status + ")" };
      return r.json();
    },
    async getAudit() {
      const r = await fetch(new URL("api/audit?limit=20", document.baseURI));
      if (!r.ok) return { ok: false, reason: "audit unavailable (HTTP " + r.status + ")" };
      return r.json();
    },
  };
  static ready = Promise.resolve();
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
async function render() {
  const info = document.querySelector("#info"), body = document.querySelector("#audit-body");
  try {
    const i = await App.page.getInfo();
    if (i.ok === false) throw new Error(i.reason);
    info.innerHTML = "<p>" + esc(i.enforcement) + "</p><p>Audience: <code>" + esc(i.audience) + "</code>. Issuer: <code>" + esc(i.issuer) + "</code>. All data is synthetic.</p>";
    const a = await App.page.getAudit();
    body.innerHTML = (a.events || []).map((e) => "<tr><td>" + e.seq + "</td><td>" + esc(e.ts) + "</td><td class='d-" + esc(e.event.decision) + "'>" + esc(e.event.decision) + "</td><td class='mono'>" + esc([e.event.reason, e.event.cap, e.event.scope, e.event.agent].filter(Boolean).join(" | ")) + "</td></tr>").join("") || "<tr><td colspan='4'>No requests yet.</td></tr>";
  } catch (e) { info.textContent = "Could not load live data: " + e.message; }
}
if (typeof document !== "undefined" && document.querySelector("#info")) render();
