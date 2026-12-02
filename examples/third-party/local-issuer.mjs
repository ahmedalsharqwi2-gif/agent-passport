// A local issuer for trying the flow offline. In production use a deployed AgentPassport issuer and ask its operator to register your SERVICE_ORIGIN.
import http from "node:http";
import { generateKeyPair, exportJWK } from "jose";
import { createIssuer } from "agent-passport/issuer";
import { createD1 } from "agent-passport/node-d1";
import { ISSUER, SERVICE, CATALOG } from "./config.mjs";

const { privateKey } = await generateKeyPair("EdDSA", { extractable: true });
const env = { DB: createD1(), ISSUER_PRIVATE_JWK: JSON.stringify(await exportJWK(privateKey)) };
// 3. Issuer configuration: your service's origin is the only registered audience, and its catalog is the issuer's policy source.
const handle = createIssuer({ issuerUrl: ISSUER, allowedOrigins: [], allowedAudiences: () => [SERVICE], catalog: CATALOG });
http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const r = await handle(new Request(ISSUER + req.url, { method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks) }), env);
  res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
}).listen(new URL(ISSUER).port, "127.0.0.1", () => console.log("local issuer on", ISSUER));
