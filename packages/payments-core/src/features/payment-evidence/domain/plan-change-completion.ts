import type {
  BindingPlanChange,
  CompletionFact,
  EvidenceFlag,
  Money,
  OfferSnapshot,
  PaymentScope,
  PaymentState,
  ProviderLine,
  Period,
  PurchaseIntent,
  SubscriptionBinding,
  TransactionBinding,
  TransactionObservation,
} from "./model.js";
import { assertIdentifier, compareTime, completionFactId, money } from "./values.js";
import { known } from "./observation-fields.js";

export type PlanChangeClassification =
  | Readonly<{ kind: "commercial"; fact: CompletionFact }>
  | Readonly<{ kind: "held"; reason: EvidenceFlag }>;
type ChangeFields = Readonly<{
  lines: readonly ProviderLine[];
  total: Money;
  currency: string;
  customerRef: string | null;
  subscriptionRef: string;
}>;
type PricedLine = ProviderLine & Required<Pick<ProviderLine, "breakdown" | "prorationTerms">>;

/** A proration rate in (0, 1], as Paddle reports it, for example "0.90513". */
const PRORATION_RATE = /^(?:0\.(?=[0-9]*[1-9])[0-9]{1,18}|1(?:\.0{1,18})?)$/u;
const held = (reason: EvidenceFlag): PlanChangeClassification => ({ kind: "held", reason });

function changeFields(observation: TransactionObservation): ChangeFields | undefined {
  const { lines, total, currency, customerRef, subscriptionRef } = observation;
  if (
    !known(lines) ||
    !known(total) ||
    !known(currency) ||
    !known(customerRef) ||
    !known(subscriptionRef) ||
    !(typeof subscriptionRef.value === "string" && subscriptionRef.value.length > 0) ||
    lines.value.some(
      (line) => !known(line.trial) || !known(line.proration) || !known(line.billingCycle),
    )
  ) {
    return;
  }
  return {
    lines: lines.value,
    total: total.value,
    currency: currency.value,
    customerRef: customerRef.value,
    subscriptionRef: subscriptionRef.value,
  };
}

function ownershipHold(
  observation: TransactionObservation,
  fields: ChangeFields,
  subscription: SubscriptionBinding,
  intent: PurchaseIntent,
): EvidenceFlag | undefined {
  if (fields.customerRef === null) {
    return "incomplete";
  }
  if (
    (subscription.customerRef !== null && subscription.customerRef !== fields.customerRef) ||
    (known(observation.intentCorrelation) &&
      observation.intentCorrelation.value !== null &&
      observation.intentCorrelation.value !== intent.intentId)
  ) {
    return "ownership_mismatch";
  }
  return;
}

const price = (offer: OfferSnapshot): string | undefined => offer.lines[0]?.providerPriceRef;

/** The latest immediate change for these prices and this stream. Its paid period ends where the
 * charged proration ends, which tells apart two upgrades between the same plans. */
function matchingChange(
  subscription: SubscriptionBinding,
  ref: string,
  charge: ProviderLine,
  credit: ProviderLine | undefined,
): BindingPlanChange | undefined {
  const candidates = (subscription.planChanges ?? []).filter(
    (change) =>
      change.billing === "prorated_now" &&
      change.providerSubscriptionRef === ref &&
      price(change.targetOffer) === charge.providerPriceRef &&
      (credit === undefined || price(change.sourceOffer) === credit.providerPriceRef),
  );
  const createdAt = charge.fullPeriodUnitCreatedAt;
  if (createdAt !== undefined) {
    if (
      credit?.fullPeriodUnitCreatedAt !== createdAt ||
      !known(charge.period) ||
      charge.period.value === null
    ) {
      return;
    }
    const billed = charge.period.value;
    // A delayed observation can arrive after another A-to-B operation. Require a single
    // matching dispatch in the billed period that already existed when the provider charged.
    const eligible = candidates.filter(
      (change) =>
        compareTime(change.period.startsAt, billed.startsAt) === 0 &&
        compareTime(change.period.endsAt, billed.endsAt) === 0 &&
        change.dispatchedAt !== undefined &&
        compareTime(change.dispatchedAt, createdAt) <= 0,
    );
    return eligible.length === 1 ? eligible[0] : undefined;
  }
  const endsAt = charge.prorationTerms?.period.endsAt;
  return (
    candidates.findLast(
      (change) => endsAt !== undefined && compareTime(change.period.endsAt, endsAt) === 0,
    ) ?? candidates.at(-1)
  );
}

function signed(part: Money, currency: string, sign: bigint): bigint | undefined {
  money(part.currency, part.minorUnits);
  const value = BigInt(part.minorUnits) * sign;
  return part.currency === currency && value >= 0n ? value : undefined;
}

/** `amount` is the line total after discount and tax; every part of its split has its sign. */
function consistentSplit(line: PricedLine, currency: string, sign: bigint): boolean {
  const amount = signed(line.amount, currency, sign),
    subtotal = signed(line.breakdown.subtotal, currency, sign),
    discount = signed(line.breakdown.discount, currency, sign),
    tax = signed(line.breakdown.tax, currency, sign);
  return (
    amount !== undefined &&
    subtotal !== undefined &&
    discount !== undefined &&
    tax !== undefined &&
    subtotal - discount + tax === amount
  );
}

function benefitSlot(offer: OfferSnapshot): string {
  const slot = offer.lines[0]?.benefitSlotId;
  if (!(typeof slot === "string" && slot.length > 0)) {
    throw new Error("Validated offer has no benefit");
  }
  return slot;
}

function prorated(line: ProviderLine): line is PricedLine {
  return line.breakdown !== undefined && line.prorationTerms !== undefined;
}

/** Normalize only a proved full-period pair. The retained provider lines still record null
 * proration, and ordinary prorated changes continue to use the explicit provider rate. */
function wholePeriodLine(line: ProviderLine, period: Period): PricedLine | undefined {
  if (
    line.fullPeriodUnitCreatedAt === undefined ||
    line.breakdown === undefined ||
    !known(line.proration) ||
    line.proration.value ||
    line.prorationTerms !== undefined ||
    !known(line.trial) ||
    line.trial.value ||
    !known(line.billingCycle) ||
    line.billingCycle.value?.interval !== "month" ||
    line.billingCycle.value.frequency !== 1 ||
    !known(line.period) ||
    line.period.value === null ||
    compareTime(line.period.value.startsAt, period.startsAt) !== 0 ||
    compareTime(line.period.value.endsAt, period.endsAt) !== 0
  ) {
    return;
  }
  return { ...line, breakdown: line.breakdown, prorationTerms: { rate: "1", period } };
}

/** Explicit proration can charge a single line. Whole-period evidence requires both sides. */
function pricedPair(
  charge: ProviderLine,
  credit: ProviderLine | undefined,
  period: Period,
): Pick<Matched, "charge" | "credit"> | undefined {
  if (
    charge.fullPeriodUnitCreatedAt !== undefined ||
    credit?.fullPeriodUnitCreatedAt !== undefined
  ) {
    if (credit === undefined) {
      return;
    }
    const wholeCharge = wholePeriodLine(charge, period);
    const wholeCredit = wholePeriodLine(credit, period);
    if (wholeCharge !== undefined && wholeCredit !== undefined) {
      return { charge: wholeCharge, credit: wholeCredit };
    }
    return;
  }
  if (prorated(charge) && (credit === undefined || prorated(credit))) {
    return { charge, credit };
  }
  return;
}

function chargeLine(line: PricedLine, offer: OfferSnapshot): boolean {
  assertIdentifier(line.providerLineRef);
  const cycle = known(line.billingCycle) ? line.billingCycle.value : null;
  return (
    line.quantity === 1 &&
    known(line.trial) &&
    !line.trial.value &&
    known(line.proration) &&
    (line.proration.value || line.fullPeriodUnitCreatedAt !== undefined) &&
    cycle?.interval === "month" &&
    cycle.frequency === 1 &&
    PRORATION_RATE.test(line.prorationTerms.rate) &&
    consistentSplit(line, offer.currency, 1n)
  );
}

function creditLine(line: PricedLine, charge: PricedLine, offer: OfferSnapshot): boolean {
  assertIdentifier(line.providerLineRef);
  return (
    line.quantity === -1 &&
    known(line.proration) &&
    (line.proration.value || line.fullPeriodUnitCreatedAt !== undefined) &&
    line.prorationTerms.rate === charge.prorationTerms.rate &&
    compareTime(line.prorationTerms.period.endsAt, charge.prorationTerms.period.endsAt) === 0 &&
    consistentSplit(line, offer.currency, -1n)
  );
}

/** Structural and arithmetic proof only. Whether the prorated subtotal matches the plan prices
 * stays with the consumer that owns the catalog. */
function chargeHold(
  change: BindingPlanChange,
  fields: ChangeFields,
  charge: PricedLine,
  credit: PricedLine | undefined,
): EvidenceFlag | undefined {
  const target = change.targetOffer;
  if (
    fields.currency !== target.currency ||
    fields.total.currency !== target.currency ||
    change.sourceOffer.currency !== target.currency
  ) {
    return "catalog_mismatch";
  }
  const period = charge.prorationTerms.period;
  money(fields.total.currency, fields.total.minorUnits);
  const total =
    BigInt(charge.amount.minorUnits) +
    (credit === undefined ? 0n : BigInt(credit.amount.minorUnits));
  return !chargeLine(charge, target) ||
    (credit !== undefined && !creditLine(credit, charge, change.sourceOffer)) ||
    compareTime(period.endsAt, change.period.endsAt) !== 0 ||
    compareTime(period.startsAt, change.period.startsAt) < 0 ||
    total !== BigInt(fields.total.minorUnits) ||
    total <= 0n
    ? "catalog_mismatch"
    : undefined;
}

type Matched = Readonly<{
  subscription: SubscriptionBinding;
  change: BindingPlanChange;
  total: Money;
  charge: PricedLine;
  credit: PricedLine | undefined;
}>;

function completion(
  scope: PaymentScope,
  observation: TransactionObservation,
  intent: PurchaseIntent,
  matched: Matched,
): CompletionFact {
  const { subscription, change, charge, credit } = matched;
  return {
    factId: completionFactId(scope, observation.transactionRef),
    scope,
    transactionRef: observation.transactionRef,
    intentId: intent.intentId,
    buyerId: intent.buyerId,
    subscriptionBasisId: subscription.bindingId,
    providerSubscriptionRef: change.providerSubscriptionRef,
    classification: "plan_change",
    offer: change.targetOffer,
    total: matched.total,
    lines: [
      {
        providerLineRef: charge.providerLineRef,
        benefitSlotId: benefitSlot(change.targetOffer),
        amount: charge.amount,
        breakdown: charge.breakdown,
        quantity: 1,
        period: charge.prorationTerms.period,
      },
    ],
    planChange: {
      operationId: change.operationId,
      sourceOffer: change.sourceOffer,
      rate: charge.prorationTerms.rate,
      ...(credit === undefined
        ? {}
        : {
            credit: {
              providerLineRef: credit.providerLineRef,
              benefitSlotId: benefitSlot(change.sourceOffer),
              amount: credit.amount,
              breakdown: credit.breakdown,
            },
          }),
    },
    source: observation.source,
  };
}

/** A completed `subscription_update` transaction is the prorated charge of an immediate plan
 * change only when this SDK dispatched a matching change for the same stream. A change made
 * elsewhere, a different line shape or inconsistent amounts are held, never granted. */
export function classifyPlanChange(
  state: PaymentState,
  scope: PaymentScope,
  observation: TransactionObservation,
  intent: PurchaseIntent,
  binding: TransactionBinding,
): PlanChangeClassification {
  const basis = intent.subscriptionBasisId;
  const subscription =
    typeof basis === "string" && basis.length > 0 ? state.subscriptionBindings[basis] : undefined;
  if (!subscription) {
    return held("unresolved_binding");
  }
  if (intent.offer.profile !== "monthly") {
    return held("unsupported");
  }
  const fields = changeFields(observation);
  if (!fields) {
    return held("incomplete");
  }
  const ownership = ownershipHold(observation, fields, subscription, intent);
  if (ownership !== undefined) {
    return held(ownership);
  }
  const charges = fields.lines.filter((line) => line.quantity > 0),
    credits = fields.lines.filter((line) => line.quantity < 0),
    [charge] = charges,
    [credit] = credits;
  if (charge === undefined || charges.length !== 1 || credits.length > 1) {
    return held("catalog_mismatch");
  }
  if (charges.length + credits.length !== fields.lines.length) {
    return held("catalog_mismatch");
  }
  const change = matchingChange(subscription, fields.subscriptionRef, charge, credit);
  if (!change) {
    return held("unsupported");
  }
  const priced = pricedPair(charge, credit, change.period);
  if (priced === undefined) {
    return held("incomplete");
  }
  const reason = chargeHold(change, fields, priced.charge, priced.credit);
  if (reason !== undefined) {
    return held(reason);
  }
  binding.customerRef ??= fields.customerRef;
  return {
    kind: "commercial",
    fact: completion(scope, observation, intent, {
      subscription,
      change,
      total: fields.total,
      ...priced,
    }),
  };
}
