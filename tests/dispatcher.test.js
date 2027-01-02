// Pages takes Functions from the repository-root /functions directory for every project, so one dispatcher
// serves the issuer and both partner services. This pins the host routing.
import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPair, exportJWK } from "../site/vendor/jose/index.js";
import { createD1 } from "../site/sdk/node-d1.js";

const load = () => import("../functions/api/[[path]].js");

test("the root function routes each host to the right handler", async () => {
  const { kindOf, onRequest } = await load();
  assert.equal(kindOf("passport-documents.pages.dev"), "documents");
  assert.equal(kindOf("6514aa2c.passport-documents.pages.dev"), "documents");
  assert.equal(kindOf("passport-travel.pages.dev"), "travel");
  assert.equal(kindOf("agent-passport-7aa.pages.dev"), "issuer");

  const env = { DB: createD1() };
  for (const [host, id] of [["passport-documents.pages.dev", "documents"], ["passport-travel.pages.dev", "travel"]]) {
    const res = await onRequest({ request: new Request(`https://${host}/api/info`), env });
    assert.equal(res.status, 200, `${host} must answer 200`);
    const body = await res.json();
    assert.equal(body.service, id);
    assert.equal(body.issuer, "https://agent-passport-7aa.pages.dev");
  }

  const { privateKey } = await generateKeyPair("EdDSA", { extractable: true });
  const issuerEnv = { DB: createD1(), ISSUER_PRIVATE_JWK: JSON.stringify(await exportJWK(privateKey)) };
  const jwks = await onRequest({ request: new Request("https://agent-passport-7aa.pages.dev/api/jwks"), env: issuerEnv });
  assert.equal(jwks.status, 200);
  assert.ok(Array.isArray((await jwks.json()).keys));
});
