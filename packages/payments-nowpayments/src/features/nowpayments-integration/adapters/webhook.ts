import { createHmac, timingSafeEqual } from "node:crypto";
import { digest, NumberToken, parseExactObject } from "./receipt.js";

// The provider's documented flat-object JSON.stringify/HMAC profile is only a
// candidate until checked against an authentic sandbox callback. No fallback
// algorithms, financial classification, network calls, or grant authority.
export function verifySandboxIpn(
  bytes: Uint8Array,
  signature: string,
  secret: string,
): Readonly<{ qualification: "NOT_QUALIFIED"; signatureMatched: boolean; bodySha256: string }> {
  if (secret.trim() === "" || !/^[0-9a-f]{128}$/iu.test(signature)) {
    throw new Error("Sandbox IPN secret and one SHA-512 signature required");
  }
  const payload = parseExactObject(bytes, true);
  const entries = Object.keys(payload)
    .toSorted()
    .map((key) => {
      // Refuse integer-like and unusual keys rather than guess provider sorting.
      if (!/^[a-z][a-z0-9_]*$/u.test(key)) {
        throw new Error("Unsupported sandbox IPN key");
      }
      const value = payload[key];
      if (value instanceof NumberToken) {
        // Match the documented JSON serialization only when it retains the exact
        // numeric lexeme. Never convert the result into an amount or a grant.
        if (JSON.stringify(Number(value.source)) !== value.source) {
          throw new Error("Unqualified sandbox IPN number serialization");
        }
        return `${JSON.stringify(key)}:${value.source}`;
      }
      if (value === null || typeof value === "string" || typeof value === "boolean") {
        return `${JSON.stringify(key)}:${JSON.stringify(value)}`;
      }
      throw new Error("Unsupported sandbox IPN value");
    });
  const canonical = `{${entries.join(",")}}`;
  const expected = createHmac("sha512", secret).update(canonical).digest();
  return {
    qualification: "NOT_QUALIFIED",
    signatureMatched: timingSafeEqual(expected, Buffer.from(signature, "hex")),
    bodySha256: digest(bytes),
  };
}
