// 2. A protected endpoint. POST /api/invoke verifies every request on THIS origin, then answers. Deny by default.
import http from "node:http";
import { createService } from "agent-passport/service";
import { createD1 } from "agent-passport/node-d1";
import { ISSUER, SERVICE, CATALOG, NOTES } from "./config.mjs";

const DB = createD1();   // nonces (replay) and the audit chain. Use Cloudflare D1 or your own SQL database in production.
const handle = createService({
  id: "notes", name: "Acme Notes", catalog: CATALOG, issuerUrl: ISSUER, allowedOrigins: [],
  resources: { "note.read": (scope) => NOTES[scope] ?? [] },
});
const port = new URL(SERVICE).port;
http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const r = await handle(new Request(SERVICE + req.url, { method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks) }), { DB });
  res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
}).listen(port, "127.0.0.1", () => console.log("Acme Notes listening on", SERVICE, "trusting issuer", ISSUER));
