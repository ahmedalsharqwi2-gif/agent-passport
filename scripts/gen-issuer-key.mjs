// Generates the issuer Ed25519 key. Prints ONLY the public JWK to stdout.
// The private JWK is written to a file with mode 0600 (default ./issuer-private.jwk.json) so it can be piped into
// `wrangler pages secret put ISSUER_PRIVATE_JWK` and then deleted. It is never printed and never committed.
import { generateKeyPair, exportJWK, calculateJwkThumbprint } from "jose";
import { writeFileSync } from "node:fs";
const out = process.argv[2] || "issuer-private.jwk.json";
const { privateKey, publicKey } = await generateKeyPair("EdDSA", { extractable: true });
const priv = await exportJWK(privateKey), pub = await exportJWK(publicKey);
writeFileSync(out, JSON.stringify(priv), { mode: 0o600 });
console.log(JSON.stringify({ ...pub, kid: await calculateJwkThumbprint(pub), alg: "EdDSA", use: "sig" }));
console.error(`private key written to ${out} (0600). Upload it as a secret, then delete the file.`);
