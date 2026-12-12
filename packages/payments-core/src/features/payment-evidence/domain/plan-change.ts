import type {
  ErrorCode,
  OfferSnapshot,
  PaymentOperation,
  Period,
  PaymentState,
  PurchaseIntent,
  SubscriptionAggregate,
  SubscriptionBinding,
  SubscriptionObservation,
  TransactionObservation,
} from "./model.js";
import { canonicalJson, compareTime, exactTime } from "./values.js";
import { known } from "./observation-fields.js";
import { subscriptionStatuses } from "./vocabulary.js";

/** Paddle refuses item changes when "the next billing period is within 30 minutes". */
export const PLAN_CHANGE_RENEWAL_LOCK_SECONDS = 1800n;

export type PlanChangeDispatch =
  | Readonly<{ kind: "refused"; code: ErrorCode; retryAt?: string }>
  | Readonly<{ kind: "dispatch"; binding: SubscriptionBinding }>;

export function offerPrices(offer: OfferSnapshot): string {
  return canonicalJson(offer.lines.map((line) => line.providerPriceRef).toSorted());
}

function sameOffer(a: OfferSnapshot, b: OfferSnapshot): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

/** The offer whose price the provider holds now: the target of the latest confirmed change. It
 * can differ from `binding.offer`, the offer the current period is paid for, while a renewal-time
 * change waits for the next period. */
export function heldOffer(binding: SubscriptionBinding): OfferSnapshot {
  return (
    (binding.planChanges ?? []).findLast((change) => change.confirmedVersion !== undefined)
      ?.targetOffer ?? binding.offer
  );
}

/** The offer paid for at `at`: an immediate change applies at once, a renewal-time change only
 * from the end of the period it was requested in. Without `at` no renewal-time change applies. */
function paidOffer(binding: SubscriptionBinding, at: string | undefined): OfferSnapshot {
  const changes = binding.planChanges ?? [];
  let offer = changes[0]?.sourceOffer ?? binding.offer;
  for (const change of changes) {
    if (
      change.confirmedVersion !== undefined &&
      (change.billing === "prorated_now" ||
        (at !== undefined && compareTime(change.period.endsAt, at) <= 0))
    ) {
      offer = change.targetOffer;
    }
  }
  return offer;
}

/** Confirms the latest dispatched change once a certified current observation shows its target
 * price. Only the latest change can confirm: a new change is dispatched only after a fresh read
 * showed the previous one either applied or not at all. The paid `binding.offer` follows an
 * immediate change at once, but a renewal-time change only once an observed period starts at or
 * after the end of the period it was requested in, so it never names a plan before it is paid. */
export function confirmPlanChange(
  binding: SubscriptionBinding,
  observation: SubscriptionObservation,
): void {
  const changes = binding.planChanges ?? [];
  const last = changes.at(-1);
  if (last === undefined) {
    return;
  }
  const confirms =
    last.confirmedVersion === undefined &&
    last.providerSubscriptionRef === observation.subscriptionRef &&
    known(observation.items) &&
    canonicalJson(observation.items.value.map((item) => item.providerPriceRef).toSorted()) ===
      offerPrices(last.targetOffer) &&
    sameOffer(last.sourceOffer, heldOffer(binding));
  if (confirms) {
    changes[changes.length - 1] = { ...last, confirmedVersion: observation.version };
  }
  const period = known(observation.currentPeriod) ? observation.currentPeriod.value : null;
  if (period !== null) {
    binding.offer = structuredClone(paidOffer(binding, period.startsAt));
  } else if (confirms && last.billing === "prorated_now") {
    binding.offer = structuredClone(last.targetOffer);
  }
}

/** A renewal bills the target of the last confirmed change whose period ended by its start. An
 * older period keeps its own offer, so a late copy of an earlier renewal still completes. */
export function renewalOffer(
  binding: SubscriptionBinding,
  fallback: OfferSnapshot,
  startsAt: string,
): OfferSnapshot {
  let offer = fallback;
  for (const change of binding.planChanges ?? []) {
    if (change.confirmedVersion !== undefined && compareTime(change.period.endsAt, startsAt) <= 0) {
      offer = change.targetOffer;
    }
  }
  return offer;
}

/** The offer a completed transaction bills. Only a renewal can follow an earlier plan change. */
export function billedOffer(
  state: PaymentState,
  observation: TransactionObservation,
  intent: PurchaseIntent,
  renewal: boolean,
): OfferSnapshot {
  const basis = intent.subscriptionBasisId;
  const binding =
    renewal && typeof basis === "string" && basis.length > 0
      ? state.subscriptionBindings[basis]
      : undefined;
  const line = known(observation.lines) ? observation.lines.value[0] : undefined;
  const period = line !== undefined && known(line.period) ? line.period.value : null;
  return binding && period ? renewalOffer(binding, intent.offer, period.startsAt) : intent.offer;
}

function renewalLocked(now: string, endsAt: string): boolean {
  const from = exactTime(now),
    to = exactTime(endsAt),
    seconds = BigInt(to.seconds) - BigInt(from.seconds);
  return (
    seconds < PLAN_CHANGE_RENEWAL_LOCK_SECONDS ||
    (seconds === PLAN_CHANGE_RENEWAL_LOCK_SECONDS && to.fraction <= from.fraction)
  );
}

type Refusal = Extract<PlanChangeDispatch, { kind: "refused" }>;

/** The single-item profile Paddle can change: active, nothing scheduled, automatic collection
 * and exactly the source price. Anything else is refused before the provider is called. */
function changeablePeriod(
  current: SubscriptionObservation,
  source: OfferSnapshot,
): Refusal | Period {
  const { status, scheduledChange, collection, items, currentPeriod } = current;
  if (
    !known(status) ||
    !known(scheduledChange) ||
    !known(collection) ||
    !known(items) ||
    !known(currentPeriod)
  ) {
    return { kind: "refused", code: "unclassified_external_state" };
  }
  const item = items.value.length === 1 ? items.value[0] : undefined;
  if (
    item === undefined ||
    status.value !== subscriptionStatuses.active ||
    scheduledChange.value !== null ||
    collection.value.kind !== "automatic" ||
    item.providerPriceRef !== source.lines[0]?.providerPriceRef ||
    !known(item.quantity) ||
    item.quantity.value !== 1 ||
    currentPeriod.value === null
  ) {
    return { kind: "refused", code: "conflict" };
  }
  return currentPeriod.value;
}

/** Checks a plan change against the freshly acquired authority and records it on the binding.
 * The caller commits that binding with the dispatch marker under the same read set. */
export function planChangeDispatch(
  binding: SubscriptionBinding | undefined,
  aggregate: SubscriptionAggregate | undefined,
  operation: PaymentOperation,
  now: string,
): PlanChangeDispatch {
  const terms = operation.planChange,
    current = aggregate?.current;
  if (
    !binding ||
    !terms ||
    !aggregate ||
    current === undefined ||
    current.subscriptionRef !== operation.providerSubscriptionRef ||
    aggregate.flags.some((item) => item === "conflict" || item === "incomplete_history")
  ) {
    return { kind: "refused", code: "unclassified_external_state" };
  }
  const held = heldOffer(binding);
  if (!sameOffer(held, terms.sourceOffer)) {
    return { kind: "refused", code: "conflict" };
  }
  const period = changeablePeriod(current, terms.sourceOffer);
  if ("kind" in period) {
    return period;
  }
  if (renewalLocked(now, period.endsAt)) {
    return { kind: "refused", code: "conflict", retryAt: period.endsAt };
  }
  // A scheduled renewal change means the provider already holds a price the buyer has not paid
  // for this period; prorating from it would bill the wrong difference.
  if (terms.billing === "prorated_now" && !sameOffer(paidOffer(binding, now), held)) {
    return { kind: "refused", code: "conflict" };
  }
  const recorded = structuredClone(binding);
  recorded.planChanges = [
    ...(recorded.planChanges ?? []),
    {
      ...structuredClone(terms),
      operationId: operation.operationId,
      providerSubscriptionRef: current.subscriptionRef,
      period: { startsAt: period.startsAt, endsAt: period.endsAt },
    },
  ];
  return { kind: "dispatch", binding: recorded };
}
