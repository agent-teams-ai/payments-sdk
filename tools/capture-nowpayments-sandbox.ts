import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

// A0 evidence collection only; not a PaymentProvider or a financial decision.
const sandboxOrigins = new Set([
  "https://api-sandbox.nowpayments.io/v1",
  "https://api.sandbox.nowpayments.io/v1",
]);
const maxBytes = 256 * 1024;
const numericFields = [
  "price_amount",
  "pay_amount",
  "actually_paid",
  "actually_paid_at_fiat",
  "outcome_amount",
] as const;
const identifierFields = [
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

class NumberToken {
  readonly source: string;
  constructor(source: string) {
    this.source = source;
  }
}

type FieldEvidence =
  | Readonly<{ kind: "missing" | "null" | "redacted" }>
  | Readonly<{ kind: "number" | "string" | "sha256"; value: string }>;

function field(
  payload: Record<string, unknown>,
  key: string,
  allowed: RegExp,
): FieldEvidence {
  if (!Object.hasOwn(payload, key)) return { kind: "missing" };
  const value = payload[key];
  if (value === null) return { kind: "null" };
  if (value instanceof NumberToken && allowed.test(value.source)) {
    return { kind: "number", value: value.source };
  }
  if (typeof value === "string" && allowed.test(value)) {
    return { kind: "string", value };
  }
  return { kind: "redacted" };
}

function digest(value: Uint8Array | string): string {
  return createHash("sha256").update(value).digest("hex");
}

function fieldsFrom(bytes: Uint8Array): Record<string, FieldEvidence> {
  const parsed: unknown = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    (_key: string, value: unknown, context?: { source?: string }): unknown => {
      if (typeof value !== "number") return value;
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

async function readBounded(response: Response): Promise<Uint8Array> {
  const reader = response.body?.getReader();
  if (reader === undefined) throw new Error("Missing response body");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new Error("Response exceeds capture limit");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}

export type SandboxRead = Readonly<{
  base: string;
  apiKey: string;
  paymentId: string;
  merchantScope: string;
}>;

export async function captureSandboxPayment(
  input: SandboxRead,
  transport: typeof fetch = fetch,
) {
  if (!sandboxOrigins.has(input.base)) throw new Error("Sandbox origin required");
  if (!/^[A-Za-z0-9_-]{1,64}$/u.test(input.paymentId)) {
    throw new Error("Invalid payment ID");
  }
  if (!/^a0-[A-Za-z0-9_-]{1,60}$/u.test(input.merchantScope)) {
    throw new Error("Use a synthetic a0- merchant scope label");
  }
  if (input.apiKey.trim() === "") throw new Error("Sandbox API key required");
  const url = `${input.base}/payment/${input.paymentId}`;
  const response = await transport(url, {
    method: "GET",
    headers: { "x-api-key": input.apiKey, accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  const bytes = await readBounded(response);
  const report = {
    environment: "sandbox" as const,
    qualification: "NOT_QUALIFIED" as const,
    merchantScope: input.merchantScope,
    observedAt: new Date().toISOString(),
    request: { method: "GET", url },
    httpStatus: response.status,
    responseSha256: digest(bytes),
  };
  const result = response.ok ? { ...report, fields: fieldsFrom(bytes) } : report;
  // Refuse even allowlisted fields if the provider unexpectedly echoes our credential.
  if (JSON.stringify(result).includes(input.apiKey)) {
    throw new Error("Credential appeared in report");
  }
  return result;
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    const report = await captureSandboxPayment({
      base: process.env["NOWPAYMENTS_SANDBOX_BASE"] ?? "",
      apiKey: process.env["NOWPAYMENTS_SANDBOX_API_KEY"] ?? "",
      paymentId: process.env["NOWPAYMENTS_SANDBOX_PAYMENT_ID"] ?? "",
      merchantScope: process.env["NOWPAYMENTS_SANDBOX_SCOPE"] ?? "",
    });
    console.log(JSON.stringify(report, null, 2));
    if (report.httpStatus < 200 || report.httpStatus >= 300) process.exitCode = 1;
  } catch {
    // No raw error, response, credential, or authorization header in logs.
    console.error("Sandbox evidence capture failed; no qualification recorded.");
    process.exitCode = 1;
  }
}
