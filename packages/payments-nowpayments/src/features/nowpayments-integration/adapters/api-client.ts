import { rawSha256 } from "@agent-teams/payments-core";
import { environmentProfile, nowPaymentsEnvironments } from "./environment.js";
import type { NowPaymentsEnvironment } from "./environment.js";
import { maxSandboxBodyBytes } from "./receipt.js";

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
      if (size > maxSandboxBodyBytes) {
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

/** The sandbox capture tools name their base explicitly; only the sandbox base is accepted. */
type SandboxConnection = Readonly<{
  base: string;
  apiKey: string;
  merchantScope: string;
}>;

/** An authenticated API connection. Its environment selects the API base from the typed table. */
export type ApiConnection = Readonly<{
  environment: NowPaymentsEnvironment;
  apiKey: string;
  merchantScope: string;
}>;

export type SandboxRead = SandboxConnection & Readonly<{ paymentId: string }>;
export type SandboxList = SandboxConnection &
  Readonly<{ invoiceId: string; page: number; limit: number; bearerToken: string }>;
export type SandboxCase = "success" | "common" | "failed" | "partially_paid";
export type SandboxCreate = SandboxConnection &
  Readonly<{
    operation: "payment" | "invoice";
    orderId: string;
    priceUsd: number;
    payCurrency: string;
    scenario?: SandboxCase;
    callbackUrl?: string;
  }>;

/** sandboxConnection admits a capture tool's explicit base only when it is the sandbox base. */
function sandboxConnection(input: SandboxConnection): ApiConnection {
  if (input.base !== nowPaymentsEnvironments.sandbox.apiBase) {
    throw new Error("Sandbox origin required");
  }
  return { environment: "sandbox", apiKey: input.apiKey, merchantScope: input.merchantScope };
}

/** validateConnection returns the API base of the connection's environment. */
function validateConnection(input: ApiConnection): string {
  const { apiBase } = environmentProfile(input.environment);
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u.test(input.merchantScope)) {
    throw new Error("Invalid canonical merchant scope");
  }
  if (input.apiKey.trim() === "") {
    throw new Error("NOWPayments API key required");
  }
  return apiBase;
}

type ProbeRequest = Readonly<{
  method: "GET" | "POST";
  path: string;
  body?: string;
  bearerToken?: string;
}>;

/** One bounded API exchange. The request record never carries the API key. */
export type ApiReceipt = Readonly<{
  merchantScope: string;
  observedAt: string;
  request: Readonly<{ method: "GET" | "POST"; url: string; bodySha256?: string }>;
  httpStatus: number;
  body: Uint8Array;
}>;
/** The receipt the public sandbox capture tools return. */
export type SandboxReceipt = ApiReceipt;

async function requestReceipt(
  input: ApiConnection,
  request: ProbeRequest,
  transport: typeof fetch,
): Promise<ApiReceipt> {
  const base = validateConnection(input);
  const { apiKey, merchantScope } = input;
  const url = `${base}${request.path}`;
  const response = await transport(url, {
    method: request.method,
    headers: {
      "x-api-key": apiKey,
      accept: "application/json",
      ...(request.bearerToken === undefined
        ? {}
        : { authorization: `Bearer ${request.bearerToken}` }),
      ...(request.body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(request.body === undefined ? {} : { body: request.body }),
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  const bytes = await readBounded(response);
  return {
    merchantScope,
    observedAt: new Date().toISOString(),
    request: {
      method: request.method,
      url,
      ...(request.body === undefined ? {} : { bodySha256: rawSha256(request.body) }),
    },
    httpStatus: response.status,
    body: bytes,
  };
}

/** readPayment performs one authenticated GET of a payment in the connection's environment. */
export async function readPayment(
  input: ApiConnection & Readonly<{ paymentId: string }>,
  transport: typeof fetch,
): Promise<ApiReceipt> {
  if (!/^[A-Za-z0-9_-]{1,64}$/u.test(input.paymentId)) {
    throw new Error("Invalid payment ID");
  }
  return requestReceipt(input, { method: "GET", path: `/payment/${input.paymentId}` }, transport);
}

export async function readSandboxPayment(
  input: SandboxRead,
  transport: typeof fetch = fetch,
): Promise<SandboxReceipt> {
  return readPayment({ ...sandboxConnection(input), paymentId: input.paymentId }, transport);
}

/** Read one bounded authenticated page. No refresh, retry or inferred completion. */
export async function readSandboxInvoicePayments(
  input: SandboxList,
  transport: typeof fetch = fetch,
): Promise<SandboxReceipt> {
  const { invoiceId, page, limit, bearerToken } = input;
  if (!/^[A-Za-z0-9_-]{1,64}$/u.test(invoiceId)) {
    throw new Error("Invalid invoice ID");
  }
  if (
    !Number.isSafeInteger(page) ||
    page < 0 ||
    page > 1_000_000 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 50
  ) {
    throw new Error("Invalid bounded page");
  }
  if (!/^[A-Za-z0-9._~-]{1,4096}$/u.test(bearerToken)) {
    throw new Error("Existing sandbox bearer token required");
  }
  const query = new URLSearchParams({ invoiceId, page: String(page), limit: String(limit) });
  return requestReceipt(
    sandboxConnection(input),
    { method: "GET", path: `/payment/?${query.toString()}`, bearerToken },
    transport,
  );
}

const cases = new Set(["success", "common", "failed", "partially_paid"]);
const operations = new Set(["payment", "invoice"]);

// Explicit sandbox mutation only. Never retry a failed/unknown POST automatically.
export async function createSandboxPaymentCase(
  input: SandboxCreate,
  transport: typeof fetch = fetch,
): Promise<SandboxReceipt> {
  if (!operations.has(input.operation)) {
    throw new Error("Invalid sandbox operation");
  }
  if (!/^a0-[A-Za-z0-9_-]{1,60}$/u.test(input.merchantScope)) {
    throw new Error("Use a synthetic a0- merchant scope label");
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
  return requestReceipt(
    sandboxConnection(input),
    { method: "POST", path: `/${input.operation}`, body },
    transport,
  );
}

/** Fixed-price direct checkout used only by the explicit synthetic provider profile. */
export async function createSyntheticDirectPayment(
  input: ApiConnection & Readonly<{ orderId: string; priceUsd: string; asset: string }>,
  transport: typeof fetch,
): Promise<ApiReceipt> {
  const { orderId, priceUsd, asset } = input;
  if (input.environment !== "sandbox" || !/^a0-[A-Za-z0-9_-]{1,60}$/u.test(input.merchantScope)) {
    throw new Error("Synthetic direct payment requires the sandbox and an a0- merchant scope");
  }
  if (
    !/^[A-Za-z0-9_-]{1,64}$/u.test(orderId) ||
    !/^(?:0|[1-9][0-9]{0,9})\.[0-9]{2}$/u.test(priceUsd) ||
    !/[1-9]/u.test(priceUsd) ||
    asset !== "usdttrc20"
  ) {
    throw new Error("Unsupported fixed-price synthetic checkout");
  }
  const body = JSON.stringify({
    price_amount: priceUsd,
    price_currency: "usd",
    pay_currency: asset,
    order_id: orderId,
    is_fixed_rate: true,
    is_fee_paid_by_user: true,
    case: "success",
  });
  return requestReceipt(input, { method: "POST", path: "/payment", body }, transport);
}

/** Real direct checkout at a fixed rate in the connection's environment. The provider mutation is
 * never retried automatically. */
export async function createDirectPayment(
  input: ApiConnection &
    Readonly<{
      orderId: string;
      priceUsd: string;
      asset: string;
      callbackUrl: string;
      feePaidByUser: boolean;
    }>,
  transport: typeof fetch,
): Promise<ApiReceipt> {
  const { orderId, priceUsd, asset, callbackUrl, feePaidByUser } = input;
  const callback = new URL(callbackUrl);
  if (
    !/^[A-Za-z0-9_-]{1,64}$/u.test(orderId) ||
    !/^(?:0|[1-9][0-9]{0,9})\.[0-9]{2}$/u.test(priceUsd) ||
    !/[1-9]/u.test(priceUsd) ||
    asset !== "usdttrc20" ||
    typeof feePaidByUser !== "boolean" ||
    callback.protocol !== "https:" ||
    callback.username !== "" ||
    callback.password !== "" ||
    callback.pathname !== "/webhooks/nowpayments" ||
    callback.search !== "" ||
    callback.hash !== ""
  ) {
    throw new Error("Unsupported direct-payment request");
  }
  const body = JSON.stringify({
    price_amount: priceUsd,
    price_currency: "usd",
    pay_currency: asset,
    order_id: orderId,
    ipn_callback_url: callback.toString(),
    is_fixed_rate: true,
    is_fee_paid_by_user: feePaidByUser,
  });
  return requestReceipt(input, { method: "POST", path: "/payment", body }, transport);
}
