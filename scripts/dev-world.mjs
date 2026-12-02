// Local copy of the whole system on three origins: site+issuer :8780, travel :8781, documents :8782. In-memory D1.
// Usage: node scripts/dev-world.mjs   (Node 22)
import http from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { generateKeyPair, exportJWK } from "jose";
import { createIssuer } from "../site/sdk/issuer.js";
import { createService } from "../site/sdk/service.js";
import { SERVICES } from "../site/sdk/catalog.js";
import { travelResources, documentResources } from "../site/sdk/resources.js";
import { createD1 } from "../site/sdk/node-d1.js";

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".md": "text/plain", ".hocon": "text/plain" };
const { privateKey } = await generateKeyPair("EdDSA", { extractable: true });
const env = { DB: createD1(), ISSUER_PRIVATE_JWK: JSON.stringify(await exportJWK(privateKey)), GEMINI_API_KEY: process.env.GEMINI_API_KEY, GEMINI_MODEL: process.env.GEMINI_MODEL, LLM_DAILY_CAP: process.env.LLM_DAILY_CAP };
const host = "127.0.0.1", APP = `http://${host}:8780`;
const T = `http://${host}:8781`, D = `http://${host}:8782`;
const issuer = createIssuer({ issuerUrl: APP, allowedOrigins: [APP], allowedAudiences: () => [T, D] });
const travel = createService({ id: "travel", name: SERVICES.travel.name, catalog: SERVICES.travel.capabilities, resources: travelResources, issuerUrl: APP, allowedOrigins: [APP], rateLimit: 100000 });
const docs = createService({ id: "documents", name: SERVICES.documents.name, catalog: SERVICES.documents.capabilities, resources: documentResources, issuerUrl: APP, allowedOrigins: [APP], rateLimit: 100000 });

function serve(port, root, api) {
  http.createServer(async (req, res) => {
    const origin = `http://${host}:${port}`;
    if (req.url.startsWith("/api/")) {
      const chunks = []; for await (const c of req) chunks.push(c);
      const r = await api(new Request(origin + req.url, { method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks) }), env);
      res.writeHead(r.status, Object.fromEntries(r.headers)); return res.end(Buffer.from(await r.arrayBuffer()));
    }
    let p = normalize(decodeURIComponent(req.url.split("?")[0])).replace(/^(\.\.[/\\])+/, "");
    let f = join(root, p);
    if (existsSync(f) && statSync(f).isDirectory()) f = join(f, "index.html");
    if (!existsSync(f)) { res.writeHead(404); return res.end("not found"); }
    res.writeHead(200, { "content-type": MIME[extname(f)] || "application/octet-stream", "access-control-allow-origin": "*" });
    res.end(readFileSync(f));
  }).listen(port, host, () => console.log("listening", `http://${host}:${port}`));
}
serve(8780, "site", issuer);
serve(8781, "services/travel/public", travel);
serve(8782, "services/documents/public", docs);
