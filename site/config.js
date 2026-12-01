// Where the two partner services live. On localhost the local dev world (scripts/dev-world.mjs) is used.
const local = ["127.0.0.1", "localhost"].includes(location.hostname);
export const ISSUER = location.origin;
export const SERVICES = local
  ? { travel: `http://${location.hostname}:8781`, documents: `http://${location.hostname}:8782` }
  : { travel: "https://passport-travel.pages.dev", documents: "https://passport-documents.pages.dev" };
