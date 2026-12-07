import { createHmac, timingSafeEqual } from "node:crypto";
import { digest, NumberToken, parseExactObject } from "./receipt.js";

// webhook.ts verifies NOWPayments IPN signatures while keeping callback bytes separate from paid facts.
// The parser retains exact numeric tokens and rejects duplicate keys before canonicalization. This adapter applies
// recursive object-key ordering and Node's JSON number representation, then checks one HMAC-SHA512 signature.
//
// A matching callback only wakes the existing evidence worker. Payments Core still requires an authenticated
// transaction read and its ownership, quote, and collection checks before a completion can be committed. Arrays,
// unsupported keys, excessive nesting, and non-finite numbers remain unqualified until authentic sandbox samples
// establish their serialization.

/**
 * canonicalIpnValue converts the exact parser's nested receipt into the value used by the provider's
 * JSON.stringify/HMAC profile. It normalizes numeric tokens through Node's Number representation and
 * recursively sorts supported object keys, matching the documented canonical form without changing the
 * retained raw receipt. It rejects arrays, non-finite numbers, and unsupported keys rather than guessing
 * provider serialization; callers use the result only for signature verification.
 */
function canonicalIpnValue(value: unknown): unknown {
  if (value instanceof NumberToken) {
    const numeric = Number(value.source);
    if (!Number.isFinite(numeric)) {
      throw new Error("Unsupported non-finite sandbox IPN number");
    }
    return numeric;
  }
  if (Array.isArray(value)) {
    throw new Error("Sandbox IPN arrays remain unqualified");
  }
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record);
    if (keys.some((key) => !/^[a-z][A-Za-z0-9_]*$/u.test(key))) {
      throw new Error("Unsupported sandbox IPN key");
    }
    return Object.fromEntries(
      keys.sort().map((key) => [key, canonicalIpnValue(record[key])]),
    );
  }
  return value;
}

/**
 * verifySandboxIpn checks one endpoint secret against the bounded callback and returns its signature
 * result with the original body digest. Invalid credentials, malformed JSON, duplicate keys, arrays, and
 * unsupported values throw before any payment evidence is admitted. A matching signature only wakes
 * durable acquisition; an authenticated transaction read still establishes collection and grant eligibility.
 */
export function verifySandboxIpn(
  bytes: Uint8Array,
  signature: string,
  secret: string,
): Readonly<{ qualification: "NOT_QUALIFIED"; signatureMatched: boolean; bodySha256: string }> {
  if (secret.trim() === "" || !/^[0-9a-f]{128}$/iu.test(signature)) {
    throw new Error("Sandbox IPN secret and one SHA-512 signature required");
  }
  const payload = parseExactObject(bytes, false);
  const canonical = JSON.stringify(canonicalIpnValue(payload));
  if (canonical === undefined) {
    throw new Error("Unsupported sandbox IPN representation");
  }
  const expected = createHmac("sha512", secret).update(canonical).digest();
  return {
    qualification: "NOT_QUALIFIED",
    signatureMatched: timingSafeEqual(expected, Buffer.from(signature, "hex")),
    bodySha256: digest(bytes),
  };
}
