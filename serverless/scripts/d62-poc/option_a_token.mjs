// Mint a token for the Option A probe. stdin: {"keyfile", "iss", "sub", "raw"?: {claims}}. Without "raw" it calls the
// production code path (lib/data-api-token.js mintDataApiToken). With "raw" it signs exactly those claims with the same
// key: used only for negative cases (expired, another role). Prints the token; never prints the key.
import { readFileSync } from "node:fs";
import { mintDataApiToken } from "../../lib/data-api-token.js";

const req = JSON.parse(readFileSync(0, "utf8"));
const k = JSON.parse(readFileSync(req.keyfile, "utf8"));
const cfg = { key: { x: k.x, d: k.d, kid: req.kid || k.kid }, iss: req.iss };
if (!req.raw) {
  process.stdout.write(await mintDataApiToken(cfg, req.sub));
} else {
  const enc = new TextEncoder();
  const b64 = (u8) => Buffer.from(u8).toString("base64url");
  const key = await crypto.subtle.importKey("jwk", { kty: "OKP", crv: "Ed25519", x: k.x, d: k.d }, { name: "Ed25519" }, false, ["sign"]);
  const h = b64(enc.encode(JSON.stringify({ alg: "EdDSA", typ: "JWT", kid: cfg.key.kid })));
  const p = b64(enc.encode(JSON.stringify(req.raw)));
  const s = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, key, enc.encode(`${h}.${p}`)));
  process.stdout.write(`${h}.${p}.${b64(s)}`);
}
