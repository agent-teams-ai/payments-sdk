import { createHmac, timingSafeEqual } from "node:crypto";
import { digest, NumberToken, parseExactObject } from "./receipt.js";

// webhook.ts verifies NOWPayments IPN signatures without promoting callbacks into paid facts.
// It mirrors documented recursive JSON canonicalization while leaving commercial proof to authenticated API evidence in Payments Core.

/** Mirrors recursive object-key ordering and Node JSON number normalization before HMAC calculation, while preserving provider field spelling. */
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

/** Verifies the provider signature only; a match is a wake-up signal, never authenticated payment evidence or grant authority. */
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
