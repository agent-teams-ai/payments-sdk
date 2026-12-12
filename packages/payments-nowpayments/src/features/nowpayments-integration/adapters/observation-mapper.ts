import { digest, exactTime, money } from "@agent-teams/payments-core";
import type {
  EvidenceSource,
  Field,
  Money,
  Observation,
  PaymentScope,
  TransactionObservation,
  VerifiedInput,
} from "@agent-teams/payments-core";
import { NumberToken, parseExactObject } from "./receipt.js";

export const NOWPAYMENTS_SYNTHETIC_PROFILE = "nowpayments-direct-synthetic-v1";
const unknown = { presence: "unknown" } as const;
const observed = <T>(value: T): Field<T> => ({ presence: "known", value });
export const directAsset = "usdttrc20";

/** How a provider read reports collected value.
 * `exact` trusts only the reported crypto and fiat amounts.
 * `sandbox_simulated` exists because the NOWPayments sandbox finishes a simulated payment
 * with `actually_paid` 0 and no fiat value (observed 2026-12-11 through the API and a signed IPN).
 * Only the sandbox factory can select it; it never applies to a non-zero or partial amount.
 */
export type DirectCollectionPolicy = "exact" | "sandbox_simulated";
export const NOWPAYMENTS_SANDBOX_SIMULATED_PROFILE = "nowpayments-direct-sandbox-simulated-v1";

/** collected returns the crypto and USD value a read proves was received. */
function collected(
  payload: Record<string, unknown>,
  policy: DirectCollectionPolicy,
): Readonly<{ actual: string | undefined; paid: Money | undefined }> {
  const actual = decimal(payload["actually_paid"]);
  const fiat = payload["actually_paid_at_fiat"];
  if (
    policy === "sandbox_simulated" &&
    payload["payment_status"] === "finished" &&
    actual === "0" &&
    (fiat === undefined || decimal(fiat) === "0")
  ) {
    // A simulated sandbox completion stands for the full fixed quote; nothing else is relaxed.
    return {
      actual: decimal(payload["pay_amount"]),
      paid: payload["price_currency"] === "usd" ? usd(payload["price_amount"]) : undefined,
    };
  }
  return {
    actual,
    paid: payload["price_currency"] === "usd" ? usd(fiat) : undefined,
  };
}

// The asset ticker specifies Tron; a separately supplied network must agree.
// This is a conservative synthetic profile, not live network qualification.
export function compatibleDirectNetwork(payload: Record<string, unknown>): boolean {
  const network = payload["network"];
  if (network === undefined) {
    return true;
  }
  return typeof network === "string" && network.toLowerCase() === "trx";
}

// Missing denomination fields can be acquired later, but explicit contradictions cannot.
function compatibleDirectDenomination(payload: Record<string, unknown>): boolean {
  return (
    compatibleDirectNetwork(payload) &&
    (payload["pay_currency"] === undefined || payload["pay_currency"] === directAsset) &&
    (payload["price_currency"] === undefined || payload["price_currency"] === "usd")
  );
}

export function wireId(value: unknown): string | undefined {
  const text = value instanceof NumberToken ? value.source : value;
  return typeof text === "string" && /^[A-Za-z0-9_-]{1,64}$/u.test(text) ? text : undefined;
}

export function decimal(value: unknown): string | undefined {
  const text = value instanceof NumberToken ? value.source : value;
  if (typeof text !== "string" || !/^(?:0|[1-9][0-9]{0,49})(?:\.[0-9]{1,30})?$/u.test(text)) {
    return;
  }
  const [whole, fraction = ""] = text.split(".");
  const significant = fraction.replace(/0+$/u, "");
  return significant === "" ? whole : `${whole}.${significant}`;
}

export function usd(value: unknown): Money | undefined {
  const text = decimal(value);
  if (text === undefined) {
    return;
  }
  const [whole, fraction = ""] = text.split(".");
  if (fraction.length > 2) {
    return;
  }
  return money("USD", (BigInt(whole ?? "0") * 100n + BigInt(fraction.padEnd(2, "0"))).toString());
}

export function usdPrice(value: Money): string {
  money(value.currency, value.minorUnits);
  if (value.currency !== "USD" || BigInt(value.minorUnits) <= 0n) {
    throw new Error("Positive USD quote required");
  }
  const digits = value.minorUnits.padStart(3, "0");
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

function statusMeaning(
  status: string,
  payload: Record<string, unknown>,
  price: Money | undefined,
  paid: Money | undefined,
  actual: string | undefined,
): TransactionObservation["statusMeaning"] {
  if (!compatibleDirectDenomination(payload)) {
    return { kind: "unsupported" };
  }
  if (["waiting", "confirming", "confirmed", "sending", "failed", "expired"].includes(status)) {
    return { kind: "not_completed" };
  }
  const amount = decimal(payload["pay_amount"]);
  // Synthetic conservative rule: explicit gross fiat proof and exact asset amount;
  // never equate requested price or net payout with actual collection.
  const settled =
    status === "finished" &&
    price !== undefined &&
    paid !== undefined &&
    price.minorUnits === paid.minorUnits &&
    BigInt(paid.minorUnits) > 0n &&
    payload["price_currency"] === "usd" &&
    payload["pay_currency"] === directAsset &&
    amount !== undefined &&
    amount !== "0" &&
    amount === actual &&
    wireId(payload["order_id"]) !== undefined;
  return settled ? { kind: "completed" } : { kind: "unsupported" };
}

function wireVersion(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return;
  }
  try {
    exactTime(value);
    return value;
  } catch {
    return;
  }
}

export function mapDirectPayment(
  payload: Record<string, unknown>,
  source: EvidenceSource,
  policy: DirectCollectionPolicy = "exact",
): TransactionObservation {
  const transactionRef = wireId(payload["payment_id"]);
  const version = wireVersion(payload["updated_at"]);
  const status = payload["payment_status"];
  if (
    transactionRef === undefined ||
    version === undefined ||
    typeof status !== "string" ||
    !/^[a-z_]{1,64}$/u.test(status)
  ) {
    throw new Error("Unversioned or invalid direct-payment observation");
  }
  const price = payload["price_currency"] === "usd" ? usd(payload["price_amount"]) : undefined;
  const { actual, paid } = collected(payload, policy);
  const correlation = wireId(payload["order_id"]);
  return {
    kind: "transaction",
    transactionRef,
    version,
    status,
    statusMeaning: statusMeaning(status, payload, price, paid, actual),
    origin: unknown,
    customerRef: unknown,
    subscriptionRef: unknown,
    intentCorrelation: correlation === undefined ? unknown : observed(correlation),
    currency: price === undefined ? unknown : observed("USD"),
    total: paid === undefined ? unknown : observed(paid),
    lines: unknown,
    fixedPrice: price === undefined ? unknown : observed(price),
    source,
  };
}

/** A signed notification with terminal, unqualified or contradictory evidence remains adverse
 * across later positive API reads. Ordinary in-flight notifications only request acquisition;
 * the authenticated read still must prove the exact collection before completion.
 */
function adverseDirectPaymentRef(
  payload: Record<string, unknown>,
  policy: DirectCollectionPolicy,
): string | undefined {
  const transactionRef = wireId(payload["payment_id"]);
  const status = payload["payment_status"];
  if (transactionRef === undefined || typeof status !== "string") {
    return;
  }
  const supportedStatuses = ["waiting", "confirming", "confirmed", "sending", "finished"];
  const expected = decimal(payload["pay_amount"]);
  const price = usd(payload["price_amount"]);
  const { actual, paid } = collected(payload, policy);
  const assetMismatch = expected !== undefined && actual !== undefined && expected !== actual;
  const fiatMismatch =
    price !== undefined && paid !== undefined && price.minorUnits !== paid.minorUnits;
  const terminalOrUnqualified = !supportedStatuses.includes(status);
  const contradictory =
    !compatibleDirectDenomination(payload) ||
    (status === "finished" && (assetMismatch || fiatMismatch));
  return terminalOrUnqualified || contradictory ? transactionRef : undefined;
}

/** A valid signed notification only wakes authenticated acquisition.
 * Explicit contradictions and terminal states are retained as adverse evidence.
 */
function notification(
  payload: Record<string, unknown>,
  source: EvidenceSource,
): Observation | undefined {
  const transactionRef = wireId(payload["payment_id"]);
  if (
    source.kind !== "verified_webhook" ||
    transactionRef === undefined ||
    typeof payload["payment_status"] !== "string"
  ) {
    return;
  }
  return {
    kind: "unsupported",
    reason: "authenticated_transaction_read_required",
    transactionRef,
    requiresTransactionRead: true,
    source,
  };
}

export function directReceipt(
  scope: PaymentScope,
  bytes: Uint8Array,
  authority: Pick<EvidenceSource, "kind" | "verification" | "query">,
  policy: DirectCollectionPolicy = "exact",
): VerifiedInput {
  const payload = parseExactObject(bytes, false);
  const retainedRepresentation = {
    representationKind: "raw_provider_body",
    encoding: "base64",
    body: Buffer.from(bytes).toString("base64"),
  } as const;
  const representationDigest = digest(retainedRepresentation);
  // The collection policy is part of the receipt identity: the same provider bytes read under
  // another policy are a different evaluation and must not deduplicate into the earlier one.
  const receiptId = digest([
    scope,
    authority.kind,
    representationDigest,
    NOWPAYMENTS_SYNTHETIC_PROFILE,
    policy,
  ]);
  const occurredAt = wireVersion(payload["updated_at"]);
  const source: EvidenceSource = {
    ...authority,
    receiptId,
    representationDigest,
    decoderVersion: NOWPAYMENTS_SYNTHETIC_PROFILE,
    apiProfile:
      policy === "sandbox_simulated"
        ? NOWPAYMENTS_SANDBOX_SIMULATED_PROFILE
        : NOWPAYMENTS_SYNTHETIC_PROFILE,
    ...(occurredAt === undefined ? {} : { occurredAt }),
  };
  // Contradictory or terminal facts from an authenticated API read are just as
  // durable as the same facts from a signed IPN. A later positive read must not
  // erase a previously observed expired/failed/partial/refunded or wrong-asset fact.
  const adverseRef = adverseDirectPaymentRef(payload, policy);
  let observation: Observation;
  if (adverseRef !== undefined) {
    observation = {
      kind: "unsupported",
      reason: "adverse_direct_payment_evidence",
      transactionRef: adverseRef,
      source,
    };
  } else {
    try {
      observation = notification(payload, source) ?? mapDirectPayment(payload, source, policy);
    } catch {
      const transactionRef = wireId(payload["payment_id"]);
      observation = {
        kind: "unsupported",
        reason: "unqualified_direct_payment_observation",
        ...(transactionRef === undefined ? {} : { transactionRef }),
        source,
      };
    }
  }
  return {
    scope,
    inputId: receiptId,
    source,
    observation,
    retainedRepresentation,
    ...(adverseRef === undefined ? {} : { adverseTransactionRef: adverseRef }),
  };
}
