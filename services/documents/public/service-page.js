// Passport Documents page. Reads this origin's own /api/info and /api/chain. Nothing is written from the page.
export class App {
  static page = {
    async getInfo() {
      const r = await fetch(new URL("api/info", document.baseURI));
      if (!r.ok) return { ok: false, reason: "service info unavailable (HTTP " + r.status + ")" };
      return r.json();
    },
    async getChain() {
      const r = await fetch(new URL("api/chain", document.baseURI));
      if (!r.ok) return { ok: false, reason: "chain proof unavailable (HTTP " + r.status + ")" };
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
    const c = await App.page.getChain();
    if (c.ok === false) throw new Error(c.reason);
    body.innerHTML = "<tr><td class='" + (c.valid ? "d-allow" : "d-deny") + "'>" + (c.valid ? "valid" : "BROKEN") + "</td><td>" + esc(String(c.length)) + "</td><td class='mono'>" + esc(String(c.first || "-").slice(0, 16)) + "…</td><td class='mono'>" + esc(String(c.last || "-").slice(0, 16)) + "…</td></tr>";
  } catch (e) { info.textContent = "Could not load live data: " + e.message; }
}
if (typeof document !== "undefined" && document.querySelector("#info")) render();
