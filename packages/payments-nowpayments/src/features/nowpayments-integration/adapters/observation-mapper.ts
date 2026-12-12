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

/** How a provider read proves collection of a fixed USD quote.
 * The paid USD value comes from the fixed-rate quote: the payment was created for `price_amount`
 * USD at a frozen rate of `pay_amount` crypto, so receiving that crypto amount pays that price.
 * `actually_paid_at_fiat` is never proof. The real authenticated GET omits it, and both the
 * provider's documented IPN example and every observed sandbox IPN report it as 0 for a
 * `finished` payment (observed 2026-12-11).
 *
 * `underpaymentToleranceBps` accepts a short crypto amount down to that many basis points below
 * the quote, for example a wallet that subtracts its withdrawal fee. Anything shorter is held.
 * `simulatedSandboxCollection` exists because the NOWPayments sandbox finishes a simulated
 * payment with `actually_paid` 0. Only the sandbox factory can select it, and it never applies
 * to a non-zero or partial amount.
 */
export type DirectCollectionPolicy = Readonly<{
  underpaymentToleranceBps: number;
  simulatedSandboxCollection: boolean;
}>;
export const exactCollection: DirectCollectionPolicy = Object.freeze({
  underpaymentToleranceBps: 0,
  simulatedSandboxCollection: false,
});
/** The largest configurable shortfall: 5 percent of the quoted crypto amount. */
export const maxUnderpaymentToleranceBps = 500;

/** Receipt API profiles say which collection outcome the evidence carries.
 * Operators review the surplus of an overpaid completion and the shortfall of a tolerated one
 * from these profiles and the retained provider body; neither changes the granted quote.
 */
export const NOWPAYMENTS_QUOTED_PROFILE = "nowpayments-direct-quoted-v1";
export const NOWPAYMENTS_OVERPAID_PROFILE = "nowpayments-direct-quoted-overpaid-v1";
export const NOWPAYMENTS_TOLERATED_PROFILE = "nowpayments-direct-quoted-underpaid-tolerated-v1";
export const NOWPAYMENTS_SANDBOX_SIMULATED_PROFILE = "nowpayments-direct-sandbox-simulated-v1";
/** An `expired` payment that received nothing. Its adverse receipt is marked unfunded, so the
 * consumer can release the order. Any later notification or read of the payment withdraws that
 * mark, and a later
 * completion stays under the retained adverse hold until an operator reviews it. */
export const NOWPAYMENTS_EXPIRED_UNPAID_PROFILE = "nowpayments-direct-expired-unpaid-v1";
/** A `failed` payment that received nothing, under exactly the same rule and withdrawal as the
 * unpaid expiry. A failure that saw any crypto or names an incoming transaction stays held. */
export const NOWPAYMENTS_FAILED_UNPAID_PROFILE = "nowpayments-direct-failed-unpaid-v1";

/** Collection compares the received crypto amount with the quoted one. */
type Collection = "exact" | "overpaid" | "tolerated" | "short" | "simulated" | "unproven";

// Exact decimal comparison: both lexemes are normalized by `decimal` to at most 30 fraction digits.
function scaled(text: string): bigint {
  const [whole, fraction = ""] = text.split(".");
  return BigInt(whole ?? "0") * 10n ** 30n + BigInt(fraction.padEnd(30, "0"));
}

/** collection classifies the crypto amount a payload reports against its own quoted amount. */
function collection(payload: Record<string, unknown>, policy: DirectCollectionPolicy): Collection {
  const expected = decimal(payload["pay_amount"]);
  const actual = decimal(payload["actually_paid"]);
  if (expected === undefined || actual === undefined || expected === "0") {
    return "unproven";
  }
  const fiat = payload["actually_paid_at_fiat"];
  if (
    policy.simulatedSandboxCollection &&
    payload["payment_status"] === "finished" &&
    actual === "0" &&
    (fiat === undefined || decimal(fiat) === "0")
  ) {
    // A simulated sandbox completion stands for the full fixed quote; nothing else is relaxed.
    return "simulated";
  }
  const quoted = scaled(expected);
  const received = scaled(actual);
  if (received === quoted) {
    return "exact";
  }
  if (received > quoted) {
    return "overpaid";
  }
  // received >= quoted * (1 - bps / 10000), without division.
  return received * 10_000n >= quoted * BigInt(10_000 - policy.underpaymentToleranceBps)
    ? "tolerated"
    : "short";
}

/** paidInFull reports whether a collection pays the whole fixed quote. */
function paidInFull(value: Collection): boolean {
  return (
    value === "exact" || value === "overpaid" || value === "tolerated" || value === "simulated"
  );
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
  collected: Collection,
): TransactionObservation["statusMeaning"] {
  if (!compatibleDirectDenomination(payload)) {
    return { kind: "unsupported" };
  }
  if (["waiting", "confirming", "confirmed", "sending", "failed", "expired"].includes(status)) {
    return { kind: "not_completed" };
  }
  // Production rule: the fixed USD quote is paid when the provider reports the payment
  // `finished` (or `partially_paid` within the configured tolerance) and the received
  // crypto amount covers the quoted amount. Net `outcome_amount` is never used.
  const settled =
    (status === "finished" || (status === "partially_paid" && collected === "tolerated")) &&
    paidInFull(collected) &&
    price !== undefined &&
    BigInt(price.minorUnits) > 0n &&
    payload["price_currency"] === "usd" &&
    payload["pay_currency"] === directAsset &&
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

/** providerTime reads `updated_at` as the API's ISO time or the IPN's epoch milliseconds, so an
 * adverse notice carries the provider time Core needs to order it against earlier reads. */
function providerTime(value: unknown): string | undefined {
  if (value instanceof NumberToken && /^[1-9][0-9]{12}$/u.test(value.source)) {
    return new Date(Number(value.source)).toISOString();
  }
  return wireVersion(value);
}

export function mapDirectPayment(
  payload: Record<string, unknown>,
  source: EvidenceSource,
  policy: DirectCollectionPolicy = exactCollection,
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
  const collected = collection(payload, policy);
  // A full collection proves exactly the quoted price; any other read proves no paid total.
  const paid = paidInFull(collected) ? price : undefined;
  const correlation = wireId(payload["order_id"]);
  return {
    kind: "transaction",
    transactionRef,
    version,
    status,
    statusMeaning: statusMeaning(status, payload, price, collected),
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
 * the authenticated read still must prove the quoted collection before completion.
 * A `finished` or `partially_paid` payment that received less than the tolerated amount is
 * adverse, so an underpayment waits for an operator instead of a later clean read.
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
  const inFlight = ["waiting", "confirming", "confirmed", "sending"];
  const collected = collection(payload, policy);
  const settledStatus = status === "finished" || status === "partially_paid";
  const terminalOrUnqualified = !inFlight.includes(status) && !settledStatus;
  const underpaid =
    settledStatus &&
    (collected === "short" || (status === "partially_paid" && collected !== "tolerated"));
  const contradictory = !compatibleDirectDenomination(payload) || underpaid;
  return terminalOrUnqualified || contradictory ? transactionRef : undefined;
}

/** unfundedTerminal names the terminal status of a payment that provably received nothing: the
 * provider expired or failed it, reports `actually_paid` exactly 0 and names no incoming
 * transaction (`payin_hash` absent or null). A missing or non-zero `actually_paid`, or any
 * `payin_hash`, is not proof that nothing arrived, so such a payment stays held for review. */
function unfundedTerminal(payload: Record<string, unknown>): "expired" | "failed" | undefined {
  const status = payload["payment_status"];
  const payin = payload["payin_hash"];
  return (status === "expired" || status === "failed") &&
    decimal(payload["actually_paid"]) === "0" &&
    (payin === undefined || payin === null)
    ? status
    : undefined;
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

/** collectionProfile names the collection outcome a receipt carries, so the consumer can audit it.
 * Only a payment the sandbox finished without any crypto carries the simulated profile.
 */
function collectionProfile(
  payload: Record<string, unknown>,
  policy: DirectCollectionPolicy,
): string {
  const unfunded = unfundedTerminal(payload);
  if (unfunded !== undefined) {
    return unfunded === "expired"
      ? NOWPAYMENTS_EXPIRED_UNPAID_PROFILE
      : NOWPAYMENTS_FAILED_UNPAID_PROFILE;
  }
  const settledStatus =
    payload["payment_status"] === "finished" || payload["payment_status"] === "partially_paid";
  switch (settledStatus ? collection(payload, policy) : "unproven") {
    case "simulated":
      return NOWPAYMENTS_SANDBOX_SIMULATED_PROFILE;
    case "overpaid":
      return NOWPAYMENTS_OVERPAID_PROFILE;
    case "tolerated":
      return NOWPAYMENTS_TOLERATED_PROFILE;
    case "exact":
    case "short":
    case "unproven":
      return NOWPAYMENTS_QUOTED_PROFILE;
  }
}

export function directReceipt(
  scope: PaymentScope,
  bytes: Uint8Array,
  authority: Pick<EvidenceSource, "kind" | "verification" | "query">,
  policy: DirectCollectionPolicy = exactCollection,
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
  const occurredAt = providerTime(payload["updated_at"]);
  const source: EvidenceSource = {
    ...authority,
    receiptId,
    representationDigest,
    decoderVersion: NOWPAYMENTS_SYNTHETIC_PROFILE,
    apiProfile: collectionProfile(payload, policy),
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
    ...(adverseRef !== undefined && unfundedTerminal(payload) !== undefined
      ? { adverseUnfunded: true }
      : {}),
  };
}
