// Cloudflare Pages Function: Passport Documents service-side verifier at /api/*.
// Env: DB (D1), ISSUER_URL, APP_ORIGINS (comma list of allowed browser origins).
import { createService } from "../_lib/sdk/service.js";
import { SERVICES } from "../_lib/sdk/catalog.js";
import { documentResources } from "../_lib/sdk/resources.js";
const cache = new Map();
export async function onRequest({ request, env }) {
  const key = (env.ISSUER_URL || "") + (env.APP_ORIGINS || "");
  if (!cache.has(key)) {
    const list = (s) => String(s || "").split(",").map((x) => x.trim()).filter(Boolean);
    cache.set(key, createService({ id: "documents", name: SERVICES.documents.name, catalog: SERVICES.documents.capabilities, resources: documentResources, issuerUrl: String(env.ISSUER_URL || "").replace(/\/+$/, ""), allowedOrigins: list(env.APP_ORIGINS) }));
  }
  return cache.get(key)(request, env);
}
