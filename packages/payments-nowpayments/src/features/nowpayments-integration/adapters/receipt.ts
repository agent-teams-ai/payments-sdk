import { createHash } from "node:crypto";

export const maxSandboxBodyBytes = 256 * 1024;
const numericFields = [
  "price_amount",
  "pay_amount",
  "actually_paid",
  "actually_paid_at_fiat",
  "amount_received",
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
  "network",
  "outcome_currency",
  "created_at",
  "updated_at",
  "valid_until",
  "expiration_estimate_date",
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof NumberToken)
  );
}

function keyCount(value: unknown): number {
  if (Array.isArray(value)) {
    return (value as readonly unknown[]).reduce<number>((count, item) => count + keyCount(item), 0);
  }
  if (isRecord(value)) {
    const values = Object.values(value);
    return values.reduce<number>((count, item) => count + keyCount(item), values.length);
  }
  return 0;
}

/** Bound nesting before JSON.parse's reviver; skip strings in a linear scan. */
function countWireKeys(text: string, flatOnly: boolean): number {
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
      if (depth > 32 || (flatOnly && depth > 1)) {
        throw new Error("Nested sandbox representation is not qualified");
      }
    } else if (token === "}" || token === "]") {
      depth -= 1;
    } else if (token === ":") {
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
  const keys = countWireKeys(text, flatOnly);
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
  if (!isRecord(parsed)) {
    throw new Error("Expected a payment response object");
  }
  if (keys !== keyCount(parsed)) {
    throw new Error("Ambiguous sandbox representation");
  }
  return parsed;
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

export function listFieldsFrom(payload: Record<string, unknown>, limit: number) {
  const data = payload["data"];
  if (!Array.isArray(data) || data.length > limit) {
    throw new Error("Invalid sandbox payment page");
  }
  const payments = (data as readonly unknown[]).map((row) => {
    if (!isRecord(row)) {
      throw new Error("Invalid sandbox payment row");
    }
    return fieldsFrom(row);
  });
  const pagination: Record<string, FieldEvidence> = {};
  for (const key of ["page", "limit", "total", "pagesCount", "pages_count"]) {
    pagination[key] = field(payload, key, /^\d{1,20}$/u);
  }
  return { payments, pagination };
}
