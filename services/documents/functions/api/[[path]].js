// Cloudflare Pages Function: Passport Documents service-side verifier at /api/*.
// Env: DB (D1), ISSUER_URL, APP_ORIGINS (comma list of allowed browser origins).
import { createService } from "../_lib/sdk/service.js";
import { SERVICES } from "../_lib/sdk/catalog.js";
import { documentResources } from "../_lib/sdk/resources.js";
const cache = new Map();
// The two values a deployment needs are fixed for this demo, so they are the fallback when the project has no
// variables set: a deployment without them used to come up answering 500 "issuer is not configured".
const DEFAULT_ISSUER_URL = "https://agent-passport-7aa.pages.dev";
const DEFAULT_APP_ORIGINS = "https://agent-passport-7aa.pages.dev";
export async function onRequest({ request, env }) {
  const issuerUrl = String(env.ISSUER_URL || DEFAULT_ISSUER_URL).replace(/\/+$/, "");
  const appOrigins = String(env.APP_ORIGINS || DEFAULT_APP_ORIGINS);
  const key = issuerUrl + appOrigins;
  if (!cache.has(key)) {
    const list = (s) => String(s || "").split(",").map((x) => x.trim()).filter(Boolean);
    cache.set(key, createService({ id: "documents", name: SERVICES.documents.name, catalog: SERVICES.documents.capabilities, resources: documentResources, issuerUrl, allowedOrigins: list(appOrigins) }));
  }
  return cache.get(key)(request, env);
}
