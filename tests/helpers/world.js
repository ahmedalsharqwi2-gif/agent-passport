// Runs the issuer and both services as three separate localhost origins (real cross-origin HTTP).
import http from "node:http";
import { generateKeyPair, exportJWK } from "../../site/vendor/jose/index.js";
import { createIssuer } from "../../site/sdk/issuer.js";
import { createService } from "../../site/sdk/service.js";
import { SERVICES } from "../../site/sdk/catalog.js";
import { travelResources, documentResources } from "../../site/sdk/resources.js";
import { createD1 } from "../../site/sdk/node-d1.js";

function listen(handler, env) {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      const chunks = []; for await (const c of req) chunks.push(c);
      const body = Buffer.concat(chunks);
      const origin = `http://127.0.0.1:${server.address().port}`;
      const request = new Request(origin + req.url, { method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : body });
      const r = await handler(request, env());
      res.writeHead(r.status, Object.fromEntries(r.headers));
      res.end(Buffer.from(await r.arrayBuffer()));
    });
    server.listen(0, "127.0.0.1", () => resolve({ server, origin: `http://127.0.0.1:${server.address().port}` }));
  });
}

export async function startWorld({ clock, modelImpl, env: extraEnv, serviceFetch } = {}) {
  const { privateKey, publicKey } = await generateKeyPair("EdDSA", { extractable: true });
  const issuerPrivate = JSON.stringify(await exportJWK(privateKey));
  const DB = createD1();
  const app = { origin: "http://app.test" };
  const state = { now: undefined };
  const env = () => ({ DB, ISSUER_PRIVATE_JWK: issuerPrivate, now: clock ? clock() : undefined, GEMINI_API_KEY: modelImpl ? 'test-double' : undefined, ...(extraEnv || {}) });
  const ports = {};
  const cell = {};
  const issuerHandler = (r, e) => cell.issuer(r, e);
  const travelHandler = (r, e) => cell.travel(r, e);
  const docsHandler = (r, e) => cell.docs(r, e);
  const i = await listen(issuerHandler, env), t = await listen(travelHandler, env), d = await listen(docsHandler, env);
  Object.assign(ports, { issuer: i.origin, travel: t.origin, documents: d.origin });
  const allowed = [app.origin];
  cell.issuer = createIssuer({ issuerUrl: i.origin, allowedOrigins: allowed, allowedAudiences: () => [t.origin, d.origin], modelImpl });
  cell.travel = createService({ id: "travel", name: SERVICES.travel.name, catalog: SERVICES.travel.capabilities, resources: travelResources, issuerUrl: i.origin, allowedOrigins: allowed, rateLimit: 1000, ...(serviceFetch ? { fetchImpl: serviceFetch } : {}) });
  cell.docs = createService({ id: "documents", name: SERVICES.documents.name, catalog: SERVICES.documents.capabilities, resources: documentResources, issuerUrl: i.origin, allowedOrigins: allowed, rateLimit: 1000, ...(serviceFetch ? { fetchImpl: serviceFetch } : {}) });
  void state; void publicKey;
  return { ...ports, DB, app, close: () => Promise.all([i, t, d].map((x) => new Promise((r) => x.server.close(r)))) };
}
