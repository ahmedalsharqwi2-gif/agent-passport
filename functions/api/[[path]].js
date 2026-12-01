// Cloudflare Pages Function: AgentPassport issuer API at /api/*.
// Env: DB (D1), ISSUER_PRIVATE_JWK (secret), APP_ORIGINS (comma list), SERVICE_ORIGINS (comma list of registered service origins).
import { createIssuer } from "../../site/sdk/issuer.js";
const cache = new Map();
export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  const key = url.origin + (env.APP_ORIGINS || "") + (env.SERVICE_ORIGINS || "");
  if (!cache.has(key)) {
    const list = (s) => String(s || "").split(",").map((x) => x.trim()).filter(Boolean);
    cache.set(key, createIssuer({ issuerUrl: url.origin, allowedOrigins: [url.origin, ...list(env.APP_ORIGINS)], allowedAudiences: () => list(env.SERVICE_ORIGINS) }));
  }
  return cache.get(key)(request, env);
}
