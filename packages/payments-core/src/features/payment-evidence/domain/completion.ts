import type {
  Money,
  PurchaseIntent,
  TransactionBinding,
  PaymentScope,
  OfferSnapshot,
  ProviderLine,
  TransactionObservation,
  SubscriptionBinding,
  CompletionFact,
  EvidenceFlag,
  PaymentState,
} from "./model.js";
import type { TransactionOriginMeaning } from "./vocabulary.js";
import { assertIdentifier, compareTime, completionFactId, money } from "./values.js";
import { transactionOriginMeaning } from "./vocabulary.js";
import { known } from "./observation-fields.js";
import { billedOffer } from "./plan-change.js";
import { classifyPlanChange } from "./plan-change-completion.js";

export function transactionStatusFlags(
  observation: Readonly<{ statusMeaning?: TransactionObservation["statusMeaning"] }>,
): EvidenceFlag[] {
  switch (observation.statusMeaning?.kind) {
    case "completed":
    case "not_completed":
      return [];
    case "unsupported":
      return ["unsupported"];
    case undefined:
    default:
      return ["incomplete"];
  }
}

export function validateOffer(offer: OfferSnapshot, scope: PaymentScope): void {
  for (const id of [offer.offerId, offer.version, offer.policyVersion, offer.applicationId]) {
    assertIdentifier(id);
  }
  if (
    offer.applicationId !== scope.applicationId ||
    !["one_time", "monthly"].includes(offer.profile) ||
    offer.lines.length !== (offer.fixedQuote === undefined ? 1 : 0) ||
    typeof offer.allowZeroTotal !== "boolean"
  ) {
    throw new TypeError("Unsupported or foreign offer");
  }
  money(offer.currency, "0");
  const rank: unknown = offer.planRank;
  if (rank !== undefined && !(Number.isSafeInteger(rank) && (rank as number) >= 0)) {
    throw new TypeError("Invalid plan rank");
  }
  if (offer.fixedQuote !== undefined) {
    const quote = offer.fixedQuote;
    assertIdentifier(quote.quoteId);
    assertIdentifier(quote.benefitSlotId);
    money(quote.amount.currency, quote.amount.minorUnits);
    if (
      offer.profile !== "one_time" ||
      quote.amount.currency !== offer.currency ||
      BigInt(quote.amount.minorUnits) <= 0n ||
      offer.allowZeroTotal
    ) {
      throw new TypeError("Invalid fixed one-time quote");
    }
  }
  for (const line of offer.lines) {
    assertIdentifier(line.benefitSlotId);
    assertIdentifier(line.providerPriceRef);
    const quantity: unknown = line.quantity;
    if (quantity !== 1) {
      throw new TypeError("Unsupported offer quantity");
    }
  }
}

/** A reported split must use the offer currency and stay non-negative. Core does not know the
 * price, so whether the split matches it stays with the consumer that owns the catalog. */
function validBreakdown(line: ProviderLine, offer: OfferSnapshot): boolean {
  if (line.breakdown === undefined) {
    return true;
  }
  return [line.breakdown.subtotal, line.breakdown.discount, line.breakdown.tax].every((part) => {
    money(part.currency, part.minorUnits);
    return part.currency === offer.currency && BigInt(part.minorUnits) >= 0n;
  });
}

function validLine(line: ProviderLine, offer: OfferSnapshot): boolean {
  const expected = offer.lines[0];
  if (
    !expected ||
    line.providerPriceRef !== expected.providerPriceRef ||
    line.quantity !== 1 ||
    line.amount.currency !== offer.currency ||
    !known(line.trial) ||
    line.trial.value ||
    !known(line.proration) ||
    line.proration.value ||
    !known(line.billingCycle)
  ) {
    return false;
  }
  money(line.amount.currency, line.amount.minorUnits);
  assertIdentifier(line.providerLineRef);
  if (BigInt(line.amount.minorUnits) < 0n || !validBreakdown(line, offer)) {
    return false;
  }
  if (offer.profile === "one_time") {
    return line.billingCycle.value === null && (!known(line.period) || line.period.value === null);
  }
  const cycle = line.billingCycle.value;
  if (
    cycle?.interval !== "month" ||
    cycle.frequency !== 1 ||
    !known(line.period) ||
    line.period.value === null
  ) {
    return false;
  }
  return compareTime(line.period.value.startsAt, line.period.value.endsAt) < 0;
}

export type Classification =
  | Readonly<{ kind: "commercial"; fact: CompletionFact; holdReason?: EvidenceFlag }>
  | Readonly<{ kind: "management" }>
  | Readonly<{ kind: "held"; reason: EvidenceFlag }>
  | Readonly<{ kind: "not_completed" }>;

type CompletionFields = Readonly<{
  lines: readonly ProviderLine[];
  total: Money;
  currency: string;
  customerRef: string | null;
}>;
type ProfileClassification =
  | Readonly<{ kind: "held"; reason: EvidenceFlag }>
  | Readonly<{
      kind: "classified";
      classification: CompletionFact["classification"];
      subscription?: Readonly<{ bindingId: string; providerSubscriptionRef: string }>;
      holdReason?: EvidenceFlag;
    }>;
function completionFields(
  observation: TransactionObservation,
  offer: OfferSnapshot,
): CompletionFields | undefined {
  if (
    !known(observation.lines) ||
    !known(observation.total) ||
    !known(observation.currency) ||
    !known(observation.origin) ||
    !known(observation.customerRef) ||
    (offer.profile === "monthly" && !known(observation.subscriptionRef))
  ) {
    return;
  }
  if (
    observation.lines.value.some(
      (line) =>
        !known(line.billingCycle) ||
        !known(line.trial) ||
        !known(line.proration) ||
        (offer.profile === "monthly" && !known(line.period)),
    )
  ) {
    return;
  }
  return {
    lines: observation.lines.value,
    total: observation.total.value,
    currency: observation.currency.value,
    customerRef: observation.customerRef.value,
  };
}
function completionHold(
  observation: TransactionObservation,
  fields: CompletionFields,
  intent: PurchaseIntent,
  binding: TransactionBinding,
  origin: TransactionOriginMeaning | undefined,
): EvidenceFlag | undefined {
  const offer = intent.offer;
  if (
    fields.currency !== offer.currency ||
    fields.total.currency !== offer.currency ||
    fields.lines.length !== offer.lines.length ||
    !fields.lines.every((line) => validLine(line, offer))
  ) {
    return "catalog_mismatch";
  }
  money(fields.total.currency, fields.total.minorUnits);
  if (
    BigInt(fields.total.minorUnits) < 0n ||
    (!offer.allowZeroTotal && fields.total.minorUnits === "0")
  ) {
    return "catalog_mismatch";
  }
  if (fields.customerRef === null) {
    return "incomplete";
  }
  if (binding.customerRef !== null && binding.customerRef !== fields.customerRef) {
    return "ownership_mismatch";
  }
  if (
    known(observation.intentCorrelation) &&
    observation.intentCorrelation.value !== null &&
    observation.intentCorrelation.value !== intent.intentId
  ) {
    return "ownership_mismatch";
  }
  if (origin === "unsupported_profile") {
    return "unsupported";
  }
  return;
}
function bindSubscriptionStream(
  subscription: SubscriptionBinding,
  ref: string,
  customerRef: string | null,
): boolean {
  if (!subscription.providerSubscriptionRefs.includes(ref)) {
    subscription.providerSubscriptionRefs.push(ref);
  }
  if (subscription.customerRef !== null && subscription.customerRef !== customerRef) {
    return false;
  }
  subscription.customerRef ??= customerRef;
  if (
    !(
      typeof subscription.selectedSubscriptionRef === "string" &&
      subscription.selectedSubscriptionRef.length > 0
    )
  ) {
    subscription.selectedSubscriptionRef = ref;
  }
  return true;
}
function renewalHold(
  state: PaymentState,
  subscription: SubscriptionBinding,
  intentId: string,
  ref: string,
): EvidenceFlag | undefined {
  const duplicateInitial =
    subscription.classificationDecision?.duplicateInitialPurchase ??
    Object.values(state.transactions).some(
      (candidate) =>
        candidate.completion?.intentId === intentId &&
        candidate.flags.includes("duplicate_initial_purchase"),
    );
  return subscription.selectedSubscriptionRef !== ref ||
    (duplicateInitial && !subscription.streamSelection)
    ? "duplicate_initial_purchase"
    : undefined;
}
function classifyMonthly(
  state: PaymentState,
  observation: TransactionObservation,
  intent: PurchaseIntent,
  binding: TransactionBinding,
  origin: TransactionOriginMeaning | undefined,
): ProfileClassification {
  const ref = known(observation.subscriptionRef) ? observation.subscriptionRef.value : null;
  if (
    !(typeof ref === "string" && ref.length > 0) ||
    !(typeof intent.subscriptionBasisId === "string" && intent.subscriptionBasisId.length > 0)
  ) {
    return { kind: "held", reason: "incomplete" };
  }
  const subscription = state.subscriptionBindings[intent.subscriptionBasisId];
  if (!subscription) {
    return { kind: "held", reason: "unresolved_binding" };
  }
  const classification =
    origin === "recurring_subscription"
      ? binding.purpose === "recovery"
        ? "recovery"
        : "renewal"
      : "initial";
  if (classification === "initial" && origin !== "checkout" && origin !== "initial_subscription") {
    return { kind: "held", reason: "unsupported" };
  }
  const customerRef = known(observation.customerRef) ? observation.customerRef.value : null;
  if (!bindSubscriptionStream(subscription, ref, customerRef)) {
    return { kind: "held", reason: "ownership_mismatch" };
  }
  const holdReason =
    classification === "renewal" || classification === "recovery"
      ? renewalHold(state, subscription, intent.intentId, ref)
      : undefined;
  return {
    kind: "classified",
    classification,
    subscription: { bindingId: subscription.bindingId, providerSubscriptionRef: ref },
    ...(holdReason ? { holdReason } : {}),
  };
}
function classifyOneTime(
  observation: TransactionObservation,
  origin: TransactionOriginMeaning | undefined,
): ProfileClassification {
  if (
    (known(observation.subscriptionRef) && observation.subscriptionRef.value !== null) ||
    origin !== "checkout"
  ) {
    return { kind: "held", reason: "unsupported" };
  }
  return { kind: "classified", classification: "one_time" };
}
function completionLines(
  lines: readonly ProviderLine[],
  offer: OfferSnapshot,
): CompletionFact["lines"] {
  return lines.map((line) => {
    const benefitSlotId = offer.lines.find(
      (expected) => expected.providerPriceRef === line.providerPriceRef,
    )?.benefitSlotId;
    if (!(typeof benefitSlotId === "string" && benefitSlotId.length > 0)) {
      throw new Error("Validated line has no benefit");
    }
    const period = known(line.period) ? line.period.value : null;
    return {
      providerLineRef: line.providerLineRef,
      benefitSlotId,
      amount: line.amount,
      ...(line.breakdown === undefined ? {} : { breakdown: line.breakdown }),
      quantity: 1,
      ...(period === null ? {} : { period }),
    };
  });
}
/** Fixed-price processors do not expose provider line/customer/subscription identities.
 * Use a durable checkout binding, the observed exact order correlation and independent
 * authenticated collection proof. Local quote identity is carried by the immutable offer. */
function fixedQuoteBindingMatches(
  observation: TransactionObservation,
  intent: PurchaseIntent,
  binding: TransactionBinding,
): boolean {
  if (
    known(observation.origin) &&
    transactionOriginMeaning(observation.origin.value) !== "checkout"
  ) {
    return false;
  }
  return (
    binding.purpose === "commercial" &&
    binding.buyerId === intent.buyerId &&
    known(observation.intentCorrelation) &&
    observation.intentCorrelation.value === intent.intentId &&
    (!known(observation.subscriptionRef) || observation.subscriptionRef.value === null) &&
    (!known(observation.lines) || observation.lines.value.length === 0)
  );
}

function fixedQuoteFields(
  observation: TransactionObservation,
  intent: PurchaseIntent,
  binding: TransactionBinding,
): CompletionFields | EvidenceFlag {
  const quote = intent.offer.fixedQuote;
  if (
    quote === undefined ||
    intent.offer.profile !== "one_time" ||
    observation.source.kind !== "authenticated_api" ||
    observation.fixedPrice === undefined ||
    !known(observation.fixedPrice) ||
    !known(observation.total) ||
    !known(observation.currency)
  ) {
    return "incomplete";
  }
  if (!fixedQuoteBindingMatches(observation, intent, binding)) {
    return "ownership_mismatch";
  }
  const requested = observation.fixedPrice.value;
  const total = observation.total.value;
  money(requested.currency, requested.minorUnits);
  money(total.currency, total.minorUnits);
  if (
    observation.currency.value !== quote.amount.currency ||
    requested.currency !== quote.amount.currency ||
    requested.minorUnits !== quote.amount.minorUnits ||
    total.currency !== quote.amount.currency ||
    total.minorUnits !== quote.amount.minorUnits
  ) {
    return "catalog_mismatch";
  }
  return { lines: [], total, currency: total.currency, customerRef: null };
}

function resolveProfile(
  state: PaymentState,
  observation: TransactionObservation,
  intent: PurchaseIntent,
  binding: TransactionBinding,
  origin: TransactionOriginMeaning | undefined,
):
  | Readonly<{ kind: "held"; reason: EvidenceFlag }>
  | Readonly<{
      kind: "ready";
      fields: CompletionFields;
      profile: Extract<ProfileClassification, { kind: "classified" }>;
    }> {
  const fixed = intent.offer.fixedQuote !== undefined;
  const fields = fixed
    ? fixedQuoteFields(observation, intent, binding)
    : completionFields(observation, intent.offer);
  if (typeof fields === "string") {
    return { kind: "held", reason: fields };
  }
  if (!fields) {
    return { kind: "held", reason: "incomplete" };
  }
  const reason = fixed ? undefined : completionHold(observation, fields, intent, binding, origin);
  if (reason) {
    return { kind: "held", reason };
  }
  const profile: ProfileClassification =
    intent.offer.profile === "monthly"
      ? classifyMonthly(state, observation, intent, binding, origin)
      : fixed
        ? { kind: "classified", classification: "one_time" }
        : classifyOneTime(observation, origin);
  if (profile.kind === "held") {
    return profile;
  }
  return { kind: "ready", fields, profile };
}

/** Final server completed classifier. Neither amount, customer nor correlation alone proves ownership. */
export function classifyCompletion(
  state: PaymentState,
  scope: PaymentScope,
  observation: TransactionObservation,
): Classification {
  const statusHold = transactionStatusFlags(observation)[0];
  if (statusHold) {
    return { kind: "held", reason: statusHold };
  }
  if (observation.statusMeaning.kind !== "completed") {
    return { kind: "not_completed" };
  }
  const binding = state.bindings[observation.transactionRef];
  if (!binding) {
    return { kind: "held", reason: "unresolved_binding" };
  }
  if (binding.purpose === "payment_method") {
    return { kind: "management" };
  }
  const origin = known(observation.origin)
    ? transactionOriginMeaning(observation.origin.value)
    : undefined;
  if (origin === "payment_method") {
    return { kind: "management" };
  }
  const originating = state.intents[binding.intentId];
  if (!originating) {
    return { kind: "held", reason: "unresolved_binding" };
  }
  if (origin === "plan_change") {
    return classifyPlanChange(state, scope, observation, originating, binding);
  }
  const offer = billedOffer(state, observation, originating, origin === "recurring_subscription");
  const intent = { ...originating, offer };
  const result = resolveProfile(state, observation, intent, binding, origin);
  if (result.kind === "held") {
    return result;
  }
  const { fields, profile } = result;
  binding.customerRef ??= fields.customerRef;
  const { classification, subscription, holdReason } = profile;
  const lines = completionLines(fields.lines, intent.offer);
  return {
    kind: "commercial",
    ...(holdReason ? { holdReason } : {}),
    fact: {
      factId: completionFactId(scope, observation.transactionRef),
      scope,
      transactionRef: observation.transactionRef,
      intentId: intent.intentId,
      buyerId: intent.buyerId,
      ...(subscription
        ? {
            subscriptionBasisId: subscription.bindingId,
            providerSubscriptionRef: subscription.providerSubscriptionRef,
          }
        : {}),
      classification,
      offer: intent.offer,
      total: fields.total,
      lines,
      source: observation.source,
    },
  };
}
