import { exactTime, transactionOrigins } from "@agent-teams/payments-core";
import type {
  AdjustmentObservation,
  CollectionMethod,
  EvidenceSource,
  Field,
  LineBreakdown,
  Observation,
  PaymentScope,
  ProviderLine,
  SubscriptionObservation,
  TransactionObservation,
  TransactionStatusMeaning,
  UnsupportedObservation,
} from "@agent-teams/payments-core";
import {
  array,
  billingCycle,
  currency,
  exactMoney,
  field,
  get,
  id,
  known,
  lineMoney,
  lineQuantity,
  nonTrial,
  nullable,
  period,
  positiveInteger,
  proration,
  prorationTerms,
  record,
  text,
  timestamp,
  unknown,
  type Mode,
  type RecordValue,
} from "./decoding.js";

const transactionEvents = new Set([
  "transaction.created",
  "transaction.ready",
  "transaction.billed",
  "transaction.paid",
  "transaction.completed",
  "transaction.updated",
  "transaction.revised",
  "transaction.canceled",
  "transaction.past_due",
  "transaction.payment_failed",
]);
const subscriptionEvents = new Set([
  "subscription.created",
  "subscription.activated",
  "subscription.trialing",
  "subscription.updated",
  "subscription.paused",
  "subscription.resumed",
  "subscription.canceled",
  "subscription.past_due",
  "subscription.imported",
]);

/** Some first-minute subscription updates bill both full units with null proration. Match each
 * unit against its price snapshot. Core still requires both signed lines and the bound period. */
function fullPeriodUnitCreatedAt(
  data: RecordValue,
  mode: Mode,
  price: RecordValue,
  totals: RecordValue,
  code: string,
): string | undefined {
  const proof = field(() => {
    const window = period(get(data, mode, "billing_period", "billingPeriod"), mode);
    const created = timestamp(get(data, mode, "created_at", "createdAt"));
    const start = exactTime(window.startsAt);
    const at = exactTime(created);
    const elapsedNanoseconds =
      (BigInt(at.seconds) - BigInt(start.seconds)) * 1_000_000_000n +
      BigInt(at.fraction) -
      BigInt(start.fraction);
    const unit = record(get(price, mode, "unit_price", "unitPrice"));
    const overrides = array(get(price, mode, "unit_price_overrides", "unitPriceOverrides"));
    const amount = exactMoney(unit["amount"], code).minorUnits;
    const subtotal = text(totals["subtotal"]).replace(/^-/, "");
    const total = text(totals["total"]).replace(/^-/, "");
    const taxMode = get(price, mode, "tax_mode", "taxMode");
    const full =
      elapsedNanoseconds >= 0n &&
      elapsedNanoseconds < 60_000_000_000n &&
      overrides.length === 0 &&
      get(unit, mode, "currency_code", "currencyCode") === code &&
      text(totals["discount"]) === "0" &&
      amount !== "0" &&
      (((taxMode === "external" || taxMode === "location") && subtotal === amount) ||
        ((taxMode === "internal" || taxMode === "location") && total === amount));
    return full ? created : undefined;
  });
  return proof.presence === "known" ? proof.value : undefined;
}

/** The event omits the detail copy of null proration; the API read includes it. */
function nullUnitProration(item: RecordValue, line: RecordValue, mode: Mode): boolean {
  return (
    item["proration"] === null &&
    (line["proration"] === null || (mode === "raw" && line["proration"] === undefined))
  );
}

function lines(data: RecordValue, mode: Mode, code: string): readonly ProviderLine[] {
  const details = record(data["details"]);
  const items = array(data["items"]).map(record),
    financialLines = array(get(details, mode, "line_items", "lineItems")).map(record);
  if (items.length === 0 || items.length !== financialLines.length) {
    throw new TypeError("Unmatched transaction items");
  }
  const prices = new Map<string, RecordValue>();
  for (const item of items) {
    const price = record(item["price"]),
      ref = id(price["id"]);
    if (prices.has(ref)) {
      throw new TypeError("Ambiguous price mapping");
    }
    prices.set(ref, item);
  }
  const lineIds = new Set<string>(),
    usedPrices = new Set<string>();
  return financialLines.map((line) => {
    const providerLineRef = id(line["id"]),
      providerPriceRef = id(get(line, mode, "price_id", "priceId"));
    if (lineIds.has(providerLineRef) || usedPrices.has(providerPriceRef)) {
      throw new TypeError("Duplicate line identity");
    }
    lineIds.add(providerLineRef);
    usedPrices.add(providerPriceRef);
    const item = prices.get(providerPriceRef);
    if (item === undefined) {
      throw new TypeError("Missing matching price");
    }
    const price = record(item["price"]),
      quantity = lineQuantity(line["quantity"]),
      credit = quantity < 0;
    if (lineQuantity(item["quantity"]) !== quantity) {
      throw new TypeError("Quantity mismatch");
    }
    const cycle = get(price, mode, "billing_cycle", "billingCycle");
    const cycleField = billingCycle(cycle, mode);
    const itemProration = proration(item["proration"], mode),
      lineProration = proration(line["proration"], mode);
    const combinedProration: Field<boolean> =
      itemProration.presence === "known" && lineProration.presence === "known"
        ? known(
            itemProration.value || lineProration.value,
            itemProration.provenance === "schema_assumed_null" ||
              lineProration.provenance === "schema_assumed_null",
          )
        : unknown();
    // Paddle's line subtotal is before discount and tax, and for a tax-inclusive price it already
    // excludes the included tax (a 10.00 inclusive price at 10% is 9.09 + 0.91). Raw and mapped
    // totals share these keys. An unreadable split is left out instead of holding the line.
    const totals = record(line["totals"]),
      split = field<LineBreakdown>(() => ({
        subtotal: lineMoney(totals["subtotal"], code, credit),
        discount: lineMoney(totals["discount"], code, credit),
        tax: lineMoney(totals["tax"], code, credit),
      }));
    const rawTerms = line["proration"] ?? item["proration"];
    const terms = field(() =>
      rawTerms === null || rawTerms === undefined ? undefined : prorationTerms(rawTerms, mode),
    );
    // API reads repeat the proration on the detail line; real webhooks may omit that copy.
    // The matching item must explicitly state null in either representation.
    const wholeUnitCreatedAt =
      data["origin"] === "subscription_update" &&
      items.length === 2 &&
      nullUnitProration(item, line, mode)
        ? fullPeriodUnitCreatedAt(data, mode, price, totals, code)
        : undefined;
    return {
      providerLineRef,
      providerPriceRef,
      quantity,
      amount: lineMoney(totals["total"], code, credit),
      ...(split.presence === "known" ? { breakdown: split.value } : {}),
      ...(wholeUnitCreatedAt === undefined ? {} : { fullPeriodUnitCreatedAt: wholeUnitCreatedAt }),
      billingCycle: cycleField,
      trial: nonTrial(get(price, mode, "trial_period", "trialPeriod"), mode),
      proration: wholeUnitCreatedAt === undefined ? combinedProration : itemProration,
      ...(terms.presence === "known" && terms.value !== undefined
        ? { prorationTerms: terms.value }
        : {}),
      period: nullable(get(data, mode, "billing_period", "billingPeriod"), mode, false, (value) =>
        period(value, mode),
      ),
    };
  });
}

/** Explicit API1 status allowlist. SDK enums do not enforce runtime values. */
function transactionStatusMeaning(status: string): TransactionStatusMeaning {
  if (status === "completed") {
    return { kind: "completed" };
  }
  if (["draft", "ready", "billed", "paid", "canceled", "past_due"].includes(status)) {
    return { kind: "not_completed" };
  }
  return { kind: "unsupported" };
}
/** API1 wire-to-core mapping. Equal spellings preserve the existing receipt/replay representation. */
function transactionOrigin(value: unknown): string {
  const origin = text(value);
  switch (origin) {
    case "web":
      return transactionOrigins.checkoutWeb;
    case "api":
      return transactionOrigins.checkoutApi;
    case "automatic":
      return transactionOrigins.checkoutAutomatic;
    case "subscription_create":
      return transactionOrigins.initialSubscription;
    case "subscription_recurring":
      return transactionOrigins.recurringSubscription;
    case "subscription_payment_method_change":
      return transactionOrigins.paymentMethodChange;
    case "subscription_update":
      return transactionOrigins.subscriptionChange;
    case "subscription_charge":
      return transactionOrigins.subscriptionCharge;
    case "subscription_recurring_manual":
      return transactionOrigins.manualSubscriptionRenewal;
    case "subscription_trial":
      return transactionOrigins.subscriptionTrial;
    // Preserve unfamiliar provider values verbatim as opaque unsupported evidence.
    default:
      return origin;
  }
}
function collectionMethod(value: unknown): CollectionMethod {
  const mode = text(value);
  if (mode === "automatic") {
    return { kind: "automatic" };
  }
  if (mode === "manual") {
    return { kind: "invoice" };
  }
  return { kind: "unsupported", value: mode };
}

function intentCorrelation(
  data: RecordValue,
  mode: Mode,
  scope: PaymentScope,
): Field<string | null> {
  const custom = get(data, mode, "custom_data", "customData");
  if (custom === null) {
    return mode === "raw" ? known(null) : unknown();
  }
  if (custom === undefined) {
    return unknown();
  }
  const metadata = record(custom)["payments"];
  if (metadata === undefined) {
    return known(null);
  }
  const binding = record(metadata);
  if (
    binding["applicationId"] !== scope.applicationId ||
    binding["paymentAccountId"] !== scope.paymentAccountId ||
    binding["environment"] !== scope.environment
  ) {
    throw new TypeError("Foreign application correlation");
  }
  return known(id(binding["intentId"]));
}

export function transactionObservation(
  value: unknown,
  mode: Mode,
  source: EvidenceSource,
  scope: PaymentScope,
): TransactionObservation {
  const data = record(value),
    status = text(data["status"]);
  if (get(data, mode, "collection_mode", "collectionMode") !== "automatic") {
    throw new TypeError("Unsupported collection mode");
  }
  const code = field(() => currency(get(data, mode, "currency_code", "currencyCode")));
  const total = field(() => {
    if (code.presence !== "known") {
      throw new TypeError("Missing currency");
    }
    const totals = record(record(data["details"])["totals"]);
    if (currency(get(totals, mode, "currency_code", "currencyCode")) !== code.value) {
      throw new TypeError("Currency mismatch");
    }
    return exactMoney(totals["total"], code.value);
  });
  return {
    kind: "transaction",
    transactionRef: id(data["id"]),
    version: timestamp(get(data, mode, "updated_at", "updatedAt")),
    status,
    statusMeaning: transactionStatusMeaning(status),
    origin: field(() => transactionOrigin(data["origin"])),
    customerRef: nullable(get(data, mode, "customer_id", "customerId"), mode, false, id),
    subscriptionRef: nullable(
      get(data, mode, "subscription_id", "subscriptionId"),
      mode,
      false,
      id,
    ),
    intentCorrelation: intentCorrelation(data, mode, scope),
    currency: code,
    total,
    lines: field(() => {
      if (code.presence !== "known") {
        throw new TypeError("Missing currency");
      }
      return lines(data, mode, code.value);
    }),
    source,
  };
}

export function subscriptionObservation(
  value: unknown,
  mode: Mode,
  source: EvidenceSource,
): SubscriptionObservation {
  const data = record(value);
  return {
    kind: "subscription",
    subscriptionRef: id(data["id"]),
    version: timestamp(get(data, mode, "updated_at", "updatedAt")),
    status: field(() => text(data["status"])),
    customerRef: nullable(get(data, mode, "customer_id", "customerId"), mode, false, id),
    scheduledChange: nullable(
      get(data, mode, "scheduled_change", "scheduledChange"),
      mode,
      true,
      (scheduled) => {
        const current = record(scheduled);
        return {
          action: text(current["action"]),
          effectiveAt: timestamp(get(current, mode, "effective_at", "effectiveAt")),
        };
      },
    ),
    currentPeriod: nullable(
      get(data, mode, "current_billing_period", "currentBillingPeriod"),
      mode,
      false,
      (current) => period(current, mode),
    ),
    collection: field(() => collectionMethod(get(data, mode, "collection_mode", "collectionMode"))),
    items: field(() =>
      array(data["items"]).map((current) => {
        const item = record(current),
          price = record(item["price"]);
        return {
          providerPriceRef: id(price["id"]),
          quantity: field(() => positiveInteger(item["quantity"])),
          billingCycle: billingCycle(get(price, mode, "billing_cycle", "billingCycle"), mode),
          trial: nonTrial(get(price, mode, "trial_period", "trialPeriod"), mode),
        };
      }),
    ),
    source,
  };
}

export function adjustmentObservation(
  value: unknown,
  mode: Mode,
  source: EvidenceSource,
): AdjustmentObservation {
  const data = record(value),
    code = currency(get(data, mode, "currency_code", "currencyCode")),
    totals = record(data["totals"]);
  if (currency(get(totals, mode, "currency_code", "currencyCode")) !== code) {
    throw new TypeError("Adjustment currency mismatch");
  }
  const allocationIds = new Set<string>();
  const allocations = array(data["items"]).map((current) => {
    const item = record(current),
      allocationId = id(item["id"]);
    if (allocationIds.has(allocationId)) {
      throw new TypeError("Duplicate adjustment item");
    }
    allocationIds.add(allocationId);
    return {
      providerLineRef: id(get(item, mode, "item_id", "itemId")),
      providerAllocationRef: allocationId,
      type: text(item["type"]),
      requestedAmount: item["amount"] === null ? null : exactMoney(item["amount"], code, true),
      amount: exactMoney(record(item["totals"])["total"], code, true),
    };
  });
  return {
    kind: "adjustment",
    adjustmentRef: id(data["id"]),
    transactionRef: id(get(data, mode, "transaction_id", "transactionId")),
    version: timestamp(get(data, mode, "updated_at", "updatedAt")),
    action: text(data["action"]),
    status: text(data["status"]),
    type: text(data["type"]),
    amount: exactMoney(totals["total"], code, true),
    allocations,
    source,
  };
}

function unsupportedRoutes(
  value: unknown,
  type: string,
  mode: Mode,
): Pick<UnsupportedObservation, "transactionRef" | "subscriptionRef"> {
  const data =
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as RecordValue)
      : {};
  const transaction = type.startsWith("transaction.")
    ? data["id"]
    : type.startsWith("adjustment.")
      ? get(data, mode, "transaction_id", "transactionId")
      : undefined;
  const subscription = type.startsWith("subscription.") ? data["id"] : undefined;
  return {
    ...(typeof transaction === "string" && /^txn_[0-9a-z]{26}$/u.test(transaction)
      ? { transactionRef: transaction }
      : {}),
    ...(typeof subscription === "string" && /^sub_[0-9a-z]{26}$/u.test(subscription)
      ? { subscriptionRef: subscription }
      : {}),
  };
}

/** Raw is decoded directly to preserve field presence; mapped API values carry explicit loss assumptions. */
export function normalizeObservation(
  value: unknown,
  type: string,
  mode: Mode,
  source: EvidenceSource,
  scope: PaymentScope,
): Observation {
  try {
    if (transactionEvents.has(type)) {
      return transactionObservation(value, mode, source, scope);
    }
    if (subscriptionEvents.has(type)) {
      return subscriptionObservation(value, mode, source);
    }
    if (
      type === "adjustment.created" ||
      type === "adjustment.updated" ||
      type === "adjustment.snapshot"
    ) {
      return adjustmentObservation(value, mode, source);
    }
    return {
      kind: "unsupported",
      reason: "unsupported_event_type",
      ...unsupportedRoutes(value, type, mode),
      source,
    };
  } catch {
    return {
      kind: "unsupported",
      reason: "invalid_or_unsupported_provider_shape",
      ...unsupportedRoutes(value, type, mode),
      source,
    };
  }
}
