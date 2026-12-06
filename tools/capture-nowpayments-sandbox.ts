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

class NumberToken {
  readonly source: string;
  constructor(source: string) {
    this.source = source;
  }
}

type FieldEvidence =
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

function digest(value: Uint8Array | string): string {
  return createHash("sha256").update(value).digest("hex");
}

function fieldsFrom(bytes: Uint8Array): Record<string, FieldEvidence> {
  const parsed: unknown = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(bytes),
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
  if (reader === undefined) {
    throw new Error("Missing response body");
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      size += value.byteLength;
      if (size > maxBytes) {
        throw new Error("Response exceeds capture limit");
      }
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => null);
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}

type SandboxConnection = Readonly<{
  base: string;
  apiKey: string;
  merchantScope: string;
}>;

export type SandboxRead = SandboxConnection & Readonly<{ paymentId: string }>;
type SandboxCase = "success" | "common" | "failed" | "partially_paid";
export type SandboxCreate = SandboxConnection &
  Readonly<{
    operation: "payment" | "invoice";
    orderId: string;
    priceUsd: number;
    payCurrency: string;
    scenario?: SandboxCase;
    callbackUrl?: string;
  }>;

function validateConnection(input: SandboxConnection): void {
  if (!sandboxOrigins.has(input.base)) {
    throw new Error("Sandbox origin required");
  }
  if (!/^a0-[A-Za-z0-9_-]{1,60}$/u.test(input.merchantScope)) {
    throw new Error("Use a synthetic a0- merchant scope label");
  }
  if (input.apiKey.trim() === "") {
    throw new Error("Sandbox API key required");
  }
}

type ProbeRequest = Readonly<{
  method: "GET" | "POST";
  path: string;
  body?: string;
}>;

async function capture(input: SandboxConnection, request: ProbeRequest, transport: typeof fetch) {
  validateConnection(input);
  const url = `${input.base}${request.path}`;
  const response = await transport(url, {
    method: request.method,
    headers: {
      "x-api-key": input.apiKey,
      accept: "application/json",
      ...(request.body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(request.body === undefined ? {} : { body: request.body }),
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  const bytes = await readBounded(response);
  const report = {
    environment: "sandbox" as const,
    qualification: "NOT_QUALIFIED" as const,
    merchantScope: input.merchantScope,
    observedAt: new Date().toISOString(),
    request: {
      method: request.method,
      url,
      ...(request.body === undefined ? {} : { bodySha256: digest(request.body) }),
    },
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

export async function captureSandboxPayment(input: SandboxRead, transport: typeof fetch = fetch) {
  if (!/^[A-Za-z0-9_-]{1,64}$/u.test(input.paymentId)) {
    throw new Error("Invalid payment ID");
  }
  return capture(input, { method: "GET", path: `/payment/${input.paymentId}` }, transport);
}

const cases = new Set(["success", "common", "failed", "partially_paid"]);
const operations = new Set(["payment", "invoice"]);

// Explicit sandbox mutation only. Never retry a failed/unknown POST automatically.
export async function createSandboxCase(input: SandboxCreate, transport: typeof fetch = fetch) {
  if (!operations.has(input.operation)) {
    throw new Error("Invalid sandbox operation");
  }
  if (!/^a0-[A-Za-z0-9_-]{1,60}$/u.test(input.orderId)) {
    throw new Error("Use a unique synthetic a0- order ID");
  }
  if (!Number.isSafeInteger(input.priceUsd) || input.priceUsd < 1 || input.priceUsd > 1000) {
    throw new Error("Use an exact whole-dollar sandbox price between 1 and 1000");
  }
  if (!/^[a-z0-9]{2,24}$/u.test(input.payCurrency)) {
    throw new Error("Invalid sandbox payment currency");
  }
  if (
    input.operation === "payment"
      ? input.scenario === undefined || !cases.has(input.scenario)
      : input.scenario !== undefined
  ) {
    throw new Error("Select a documented direct-payment sandbox case only for payment");
  }
  if (input.callbackUrl !== undefined) {
    const callback = new URL(input.callbackUrl);
    if (callback.protocol !== "https:" || callback.username || callback.password || callback.hash) {
      throw new Error("Use an owned HTTPS sandbox callback endpoint");
    }
  }
  const body = JSON.stringify({
    price_amount: input.priceUsd,
    price_currency: "usd",
    pay_currency: input.payCurrency,
    order_id: input.orderId,
    ...(input.scenario === undefined ? {} : { case: input.scenario }),
    ...(input.callbackUrl === undefined ? {} : { ipn_callback_url: input.callbackUrl }),
  });
  return capture(input, { method: "POST", path: `/${input.operation}`, body }, transport);
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    const connection = {
      base: process.env["NOWPAYMENTS_SANDBOX_BASE"] ?? "",
      apiKey: process.env["NOWPAYMENTS_SANDBOX_API_KEY"] ?? "",
      merchantScope: process.env["NOWPAYMENTS_SANDBOX_SCOPE"] ?? "",
    };
    const operation = process.env["NOWPAYMENTS_SANDBOX_OPERATION"] ?? "read";
    const report =
      operation === "read"
        ? await captureSandboxPayment({
            ...connection,
            paymentId: process.env["NOWPAYMENTS_SANDBOX_PAYMENT_ID"] ?? "",
          })
        : await createSandboxCase({
            ...connection,
            operation: operation as SandboxCreate["operation"],
            orderId: process.env["NOWPAYMENTS_SANDBOX_ORDER_ID"] ?? "",
            priceUsd: Number(process.env["NOWPAYMENTS_SANDBOX_PRICE_USD"] ?? ""),
            payCurrency: process.env["NOWPAYMENTS_SANDBOX_PAY_CURRENCY"] ?? "",
            ...(process.env["NOWPAYMENTS_SANDBOX_CASE"] === undefined
              ? {}
              : { scenario: process.env["NOWPAYMENTS_SANDBOX_CASE"] as SandboxCase }),
            ...(process.env["NOWPAYMENTS_SANDBOX_CALLBACK_URL"] === undefined
              ? {}
              : { callbackUrl: process.env["NOWPAYMENTS_SANDBOX_CALLBACK_URL"] }),
          });
    console.log(JSON.stringify(report, null, 2));
    if (report.httpStatus < 200 || report.httpStatus >= 300) {
      process.exitCode = 1;
    }
  } catch {
    // No raw error, response, credential, or authorization header in logs.
    console.error(
      "Sandbox evidence capture failed; no qualification recorded. Never retry an unknown POST automatically.",
    );
    process.exitCode = 1;
  }
}
