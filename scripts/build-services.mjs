// Builds self-contained deploy directories dist/travel and dist/documents (static files + functions + copied shared code).
import { cpSync, mkdirSync, rmSync, existsSync } from "node:fs";
for (const s of ["travel", "documents"]) {
  const out = `dist/${s}`;
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  cpSync(`services/${s}/public`, `${out}/public`, { recursive: true });
  cpSync(`services/${s}/functions`, `${out}/functions`, { recursive: true });
  for (const f of ["service.js", "http.js", "protocol.js", "catalog.js", "resources.js"]) cpSync(`site/sdk/${f}`, `${out}/functions/_lib/sdk/${f}`);
  cpSync("site/vendor", `${out}/functions/_lib/vendor`, { recursive: true });
  if (existsSync("services/_headers")) cpSync("services/_headers", `${out}/public/_headers`);
  console.log("built", out);
}
