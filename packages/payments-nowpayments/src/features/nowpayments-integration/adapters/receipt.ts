import { createHash } from "node:crypto";

export const maxSandboxBodyBytes = 256 * 1024;
const numericFields = [
  "price_amount",
  "pay_amount",
  "actually_paid",
  "actually_paid_at_fiat",
  "outcome_amount",
] as const;
const identifierFields = [
  "id",
  "payment_id",
  "invoice_id",
  "purchase_id",
  "parent_payment_id",
] as const;
const textFields = [
  "payment_status",
  "price_currency",
  "pay_currency",
  "outcome_currency",
  "created_at",
  "updated_at",
] as const;

export class NumberToken {
  readonly source: string;
  constructor(source: string) {
    this.source = source;
  }
}

export type FieldEvidence =
  | Readonly<{ kind: "missing" | "null" | "redacted" }>
  | Readonly<{ kind: "number" | "string" | "sha256"; value: string }>;

function field(payload: Record<string, unknown>, key: string, allowed: RegExp): FieldEvidence {
  if (!Object.hasOwn(payload, key)) {
    return { kind: "missing" };
  }
  const value = payload[key];
  if (value === null) {
    return { kind: "null" };
  }
  if (value instanceof NumberToken && allowed.test(value.source)) {
    return { kind: "number", value: value.source };
  }
  if (typeof value === "string" && allowed.test(value)) {
    return { kind: "string", value };
  }
  return { kind: "redacted" };
}

export function digest(value: Uint8Array | string): string {
  return createHash("sha256").update(value).digest("hex");
}

function countRootKeys(text: string, flatOnly: boolean): number {
  // JSON.parse validates grammar. Count root keys outside string tokens to
  // reject ambiguous duplicate root keys. Only the IPN candidate requires a
  // flat body; API probes may retain unknown nested data via the raw digest.
  let depth = 0;
  let keys = 0;
  let inString = false;
  let escaped = false;
  for (const token of text) {
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (token === "\\") {
        escaped = true;
      } else if (token === '"') {
        inString = false;
      }
      continue;
    }
    if (token === '"') {
      inString = true;
    } else if (token === "{" || token === "[") {
      depth += 1;
      if (flatOnly && depth > 1) {
        throw new Error("Nested sandbox IPN representation is not qualified");
      }
    } else if (token === "}" || token === "]") {
      depth -= 1;
    } else if (token === ":" && depth === 1) {
      keys += 1;
    }
  }
  return keys;
}

export function parseExactObject(bytes: Uint8Array, flatOnly: boolean): Record<string, unknown> {
  if (bytes.byteLength > maxSandboxBodyBytes) {
    throw new Error("Response exceeds capture limit");
  }
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const parsed: unknown = JSON.parse(
    text,
    (_key: string, value: unknown, context?: { source?: string }): unknown => {
      if (typeof value !== "number") {
        return value;
      }
      if (context?.source === undefined) {
        throw new Error("Exact JSON number source unavailable");
      }
      return new NumberToken(context.source);
    },
  );
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    Array.isArray(parsed) ||
    parsed instanceof NumberToken
  ) {
    throw new Error("Expected a payment response object");
  }
  const payload = parsed as Record<string, unknown>;
  if (countRootKeys(text, flatOnly) !== Object.keys(payload).length) {
    throw new Error("Ambiguous sandbox representation");
  }
  return payload;
}

export function fieldsFrom(payload: Record<string, unknown>): Record<string, FieldEvidence> {
  const fields: Record<string, FieldEvidence> = {};
  for (const key of numericFields) {
    fields[key] = field(payload, key, /^-?\d{1,100}(?:\.\d{1,100})?(?:[eE][+-]?\d{1,4})?$/u);
  }
  for (const key of identifierFields) {
    fields[key] = field(payload, key, /^[A-Za-z0-9_-]{1,64}$/u);
  }
  for (const key of textFields) {
    fields[key] = field(payload, key, /^[A-Za-z0-9_.:+-]{1,64}$/u);
  }
  const order = payload["order_id"];
  fields["order_id"] =
    typeof order === "string"
      ? { kind: "sha256", value: digest(order) }
      : order === null
        ? { kind: "null" }
        : Object.hasOwn(payload, "order_id")
          ? { kind: "redacted" }
          : { kind: "missing" };
  return fields;
}
