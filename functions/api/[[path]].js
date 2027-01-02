// Cloudflare Pages Function: one handler for all three deployments, chosen by hostname.
// Pages takes Functions from this repository-root /functions directory for every project, so a single dispatcher
// keeps the issuer and the two partner services deploying from the same source.
// Env: DB (D1), ISSUER_PRIVATE_JWK (secret, issuer only), APP_ORIGINS, SERVICE_ORIGINS, ISSUER_URL (optional).
import { createIssuer } from "../../site/sdk/issuer.js";
import { createService } from "../../site/sdk/service.js";
import { SERVICES } from "../../site/sdk/catalog.js";
import { travelResources, documentResources } from "../../site/sdk/resources.js";

const DEFAULT_ISSUER_URL = "https://agent-passport-7aa.pages.dev";
const DEFAULT_APP_ORIGINS = "https://agent-passport-7aa.pages.dev";
const DEFAULT_SERVICE_ORIGINS = "https://passport-travel.pages.dev,https://passport-documents.pages.dev";
const cache = new Map();
const list = (s) => String(s || "").split(",").map((x) => x.trim()).filter(Boolean);

export function kindOf(hostname) {
  if (hostname.includes("passport-documents")) return "documents";
  if (hostname.includes("passport-travel")) return "travel";
  return "issuer";
}

export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  const kind = kindOf(url.hostname);
  const key = [kind, url.origin, env.APP_ORIGINS || "", env.SERVICE_ORIGINS || "", env.ISSUER_URL || ""].join("|");
  if (!cache.has(key)) {
    if (kind === "issuer") {
      const serviceOrigins = list(env.SERVICE_ORIGINS).length ? list(env.SERVICE_ORIGINS) : list(DEFAULT_SERVICE_ORIGINS);
      cache.set(key, createIssuer({
        issuerUrl: url.origin,
        allowedOrigins: [url.origin, ...list(env.APP_ORIGINS)],
        allowedAudiences: () => serviceOrigins,
      }));
    } else {
      const issuerUrl = String(env.ISSUER_URL || DEFAULT_ISSUER_URL).replace(/\/+$/, "");
      const appOrigins = list(env.APP_ORIGINS).length ? list(env.APP_ORIGINS) : list(DEFAULT_APP_ORIGINS);
      cache.set(key, createService({
        id: kind,
        name: SERVICES[kind].name,
        catalog: SERVICES[kind].capabilities,
        resources: kind === "travel" ? travelResources : documentResources,
        issuerUrl,
        allowedOrigins: appOrigins,
      }));
    }
  }
  return cache.get(key)(request, env);
}
