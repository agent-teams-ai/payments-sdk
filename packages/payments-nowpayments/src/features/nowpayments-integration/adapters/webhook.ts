import { createHmac, timingSafeEqual } from "node:crypto";
import { rawSha256 } from "@agent-teams/payments-core";
import { NumberToken, parseExactObject } from "./receipt.js";

// webhook.ts verifies NOWPayments IPN signatures while keeping callback bytes separate from paid facts.
// The parser retains exact numeric tokens and rejects duplicate keys before canonicalization. This adapter applies
// recursive object-key ordering and Node's JSON number representation, then checks one HMAC-SHA512 signature.
//
// A matching callback only wakes the existing evidence worker. Payments Core still requires an authenticated
// transaction read and its ownership, quote, and collection checks before a completion can be committed. Arrays,
// unsupported keys, excessive nesting, and non-finite numbers remain unqualified until authentic samples
// establish their serialization. Sandbox and production use the same documented algorithm with their own secret.

/** No qualified IPN amount, identifier or time needs a longer number lexeme; receipt fields accept at
 * most 100 integer and 100 fraction digits. Longer tokens are refused before any parsing. */
const maxIpnNumberLength = 256;

/** exactDecimal renders a JSON number lexeme as sign, significant digits and a power of ten, so two
 * lexemes compare equal exactly when they denote the same decimal value. */
function exactDecimal(source: string): string | undefined {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/u.exec(source);
  if (match === null) {
    return;
  }
  const [, sign = "", whole = "", fraction = "", exponent = "0"] = match;
  const digits = `${whole}${fraction}`.replace(/^0+/u, "");
  // Strip trailing zeros with a linear scan: this runs on unauthenticated IPN bytes before the
  // signature check, and an unanchored `0+$` regex is quadratic on long runs of zeros.
  let end = digits.length;
  while (end > 0 && digits.charCodeAt(end - 1) === 48) {
    end -= 1;
  }
  const significant = digits.slice(0, end);
  if (significant === "") {
    return "0";
  }
  const power = Number(exponent) - fraction.length + (digits.length - significant.length);
  return `${sign}${significant}e${power}`;
}

/**
 * canonicalIpnValue converts the exact parser's nested receipt into the value used by the provider's
 * JSON.stringify/HMAC profile. It normalizes numeric tokens through Node's Number representation and
 * recursively sorts supported object keys, matching the documented canonical form without changing the
 * retained raw receipt. It rejects arrays, non-finite numbers, and unsupported keys rather than guessing
 * provider serialization; callers use the result only for signature verification.
 */
function canonicalIpnValue(value: unknown): unknown {
  if (value instanceof NumberToken) {
    if (value.source.length > maxIpnNumberLength) {
      throw new Error("IPN number is longer than any qualified value");
    }
    const numeric = Number(value.source);
    if (!Number.isFinite(numeric)) {
      throw new Error("Unsupported non-finite IPN number");
    }
    // The signature covers Node's number form, while amounts are read from the exact lexeme. A
    // lexeme with more precision than that form would keep a genuine signature but change the
    // amount, so only lexemes that denote exactly the signed value are accepted.
    if (exactDecimal(value.source) !== exactDecimal(String(numeric))) {
      throw new Error("IPN number does not match its signed value");
    }
    return numeric;
  }
  if (Array.isArray(value)) {
    throw new Error("IPN arrays remain unqualified");
  }
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record);
    if (keys.some((key) => !/^[a-z][A-Za-z0-9_]*$/u.test(key))) {
      throw new Error("Unsupported IPN key");
    }
    return Object.fromEntries(keys.toSorted().map((key) => [key, canonicalIpnValue(record[key])]));
  }
  return value;
}

/**
 * verifyIpnSignature checks one endpoint secret against the bounded callback and returns its signature
 * result with the original body digest. Invalid credentials, malformed JSON, duplicate keys, arrays, and
 * unsupported values throw before any payment evidence is admitted. A matching signature only wakes
 * durable acquisition; an authenticated transaction read still establishes collection and grant eligibility.
 * No error names the secret, the signature or a body value.
 */
export function verifyIpnSignature(
  bytes: Uint8Array,
  signature: string,
  secret: string,
): Readonly<{ signatureMatched: boolean; bodySha256: string }> {
  if (secret.trim() === "" || !/^[0-9a-f]{128}$/iu.test(signature)) {
    throw new Error("IPN secret and one SHA-512 signature required");
  }
  const payload = parseExactObject(bytes, false);
  const canonical = JSON.stringify(canonicalIpnValue(payload));
  const expected = createHmac("sha512", secret).update(canonical).digest();
  return {
    signatureMatched: timingSafeEqual(expected, Buffer.from(signature, "hex")),
    bodySha256: rawSha256(bytes),
  };
}

/** verifySandboxIpn is the sandbox capture tool's check: the same verification, marked unqualified. */
export function verifySandboxIpn(
  bytes: Uint8Array,
  signature: string,
  secret: string,
): Readonly<{ qualification: "NOT_QUALIFIED"; signatureMatched: boolean; bodySha256: string }> {
  return { qualification: "NOT_QUALIFIED", ...verifyIpnSignature(bytes, signature, secret) };
}
