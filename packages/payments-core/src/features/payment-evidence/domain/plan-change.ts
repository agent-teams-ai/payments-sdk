import type {
  BindingPlanChange,
  ErrorCode,
  OfferSnapshot,
  PaymentOperation,
  Period,
  PaymentState,
  PlanChangeBilling,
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
/** A plan change still unsent this long after the buyer asked is refused, never sent late. */
const DISPATCH_WINDOW_SECONDS = 900n;
/** Changes dispatched within one paid period. With compaction this bounds the history a binding
 * stores and publishes in its subscription evidence. */
const CHANGES_PER_PERIOD = 3;
/** History length from which changes of periods that already ended are compacted. */
const HISTORY_LIMIT = 12;

export type PlanChangeDispatch =
  | Readonly<{ kind: "refused"; code: ErrorCode; retryAt?: string }>
  | Readonly<{ kind: "dispatch"; binding: SubscriptionBinding }>;

/** The owner's rule, measured against the plan the current period is paid for: an upgrade is
 * charged now, while a downgrade or a switch at the same rank waits for the renewal, which also
 * covers changing back to the paid plan to cancel a pending downgrade. */
export function directionRefusal(
  billing: PlanChangeBilling,
  paidRank: number | undefined,
  targetRank: number | undefined,
): ErrorCode | undefined {
  if (paidRank === undefined || targetRank === undefined) {
    return "catalog_mismatch";
  }
  const allowed = billing === "prorated_now" ? targetRank > paidRank : targetRank <= paidRank;
  return allowed ? undefined : "validation";
}

export function offerPrices(offer: OfferSnapshot): string {
  return canonicalJson(offer.lines.map((line) => line.providerPriceRef).toSorted());
}

function sameOffer(a: OfferSnapshot, b: OfferSnapshot): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

/** The same plan at the provider, whatever catalog version or rank each snapshot was taken
 * with: a subscription bought before 0.8 has no rank, and a later change targets the catalog's
 * current snapshot of the same plan. */
function samePlan(a: OfferSnapshot, b: OfferSnapshot): boolean {
  return a.offerId === b.offerId && offerPrices(a) === offerPrices(b);
}

/** Whether `to` is at most `limit` seconds after `from`. */
function within(from: string, to: string, limit: bigint): boolean {
  const start = exactTime(from),
    end = exactTime(to),
    seconds = BigInt(end.seconds) - BigInt(start.seconds);
  return seconds < limit || (seconds === limit && end.fraction <= start.fraction);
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

/** What `paidOffer` reads from a binding, so a Host can pass the binding it read. */
export type PaidPlanSource = Readonly<{
  offer: OfferSnapshot;
  planChanges?: readonly BindingPlanChange[];
}>;

/** The offer paid for at `at`: an immediate change applies at once, a renewal-time change only
 * from the end of the period it was requested in. Without `at` no renewal-time change applies.
 * Unlike `binding.offer`, it does not wait for the next period to be observed, so it is the plan
 * a plan change is judged against. */
export function paidOffer(binding: PaidPlanSource, at: string | undefined): OfferSnapshot {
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
  // Only the stream the changes were made on can confirm them or move the paid offer.
  if (last === undefined || last.providerSubscriptionRef !== observation.subscriptionRef) {
    return;
  }
  const confirms =
    last.confirmedVersion === undefined &&
    known(observation.items) &&
    canonicalJson(observation.items.value.map((item) => item.providerPriceRef).toSorted()) ===
      offerPrices(last.targetOffer) &&
    samePlan(last.sourceOffer, heldOffer(binding));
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

/** What a renewal transaction bills: its sorted price refs and its subscription stream. */
type Billed = Readonly<{ prices: string; subscriptionRef: string | null }>;

/** A renewal bills the target of the last confirmed change whose period ended by its start. An
 * older period keeps its own offer, so a late copy of an earlier renewal still completes. A
 * renewal can also complete before the subscription update that confirms the latest change: one
 * on the same stream billing exactly that change's target, from the end of its period, is billed
 * by that change. */
export function renewalOffer(
  binding: SubscriptionBinding,
  fallback: OfferSnapshot,
  startsAt: string,
  billed?: Billed,
): OfferSnapshot {
  const changes = binding.planChanges ?? [];
  let offer = changes[0]?.sourceOffer ?? fallback;
  for (const change of changes) {
    if (change.confirmedVersion !== undefined && compareTime(change.period.endsAt, startsAt) <= 0) {
      offer = change.targetOffer;
    }
  }
  const last = changes.at(-1);
  return last !== undefined &&
    last.confirmedVersion === undefined &&
    compareTime(last.period.endsAt, startsAt) <= 0 &&
    billed?.subscriptionRef === last.providerSubscriptionRef &&
    billed.prices === offerPrices(last.targetOffer) &&
    samePlan(last.sourceOffer, offer)
    ? last.targetOffer
    : offer;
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
  const lines = known(observation.lines) ? observation.lines.value : [];
  const line = lines[0];
  const period = line !== undefined && known(line.period) ? line.period.value : null;
  const billed = {
    prices: canonicalJson(lines.map((item) => item.providerPriceRef).toSorted()),
    subscriptionRef: known(observation.subscriptionRef) ? observation.subscriptionRef.value : null,
  };
  return binding && period
    ? renewalOffer(binding, intent.offer, period.startsAt, billed)
    : intent.offer;
}

export type PlanChangeRefusal = Extract<PlanChangeDispatch, { kind: "refused" }>;

/** The history a new change is appended to. The fresh read just showed the held price, so an
 * unconfirmed latest change never took effect and is dropped. A long history sheds the changes
 * of periods that ended before this one, but only while the plan held, paid and renewed from
 * this period on stays exactly the same. A late transaction of a shed period is held. */
function retainedHistory(
  binding: SubscriptionBinding,
  period: Period,
  now: string,
): BindingPlanChange[] {
  const changes = binding.planChanges ?? [];
  const live = changes.at(-1)?.confirmedVersion === undefined ? changes.slice(0, -1) : [...changes];
  let first = 0;
  for (const change of live) {
    if (
      live.length - first < HISTORY_LIMIT ||
      compareTime(change.period.endsAt, period.startsAt) > 0
    ) {
      break;
    }
    first += 1;
  }
  if (first === 0) {
    return live;
  }
  const kept = live.slice(first),
    before = { ...binding, planChanges: live },
    after = { ...binding, planChanges: kept };
  const unchanged = [period.startsAt, period.endsAt].every((at) =>
    sameOffer(renewalOffer(before, binding.offer, at), renewalOffer(after, binding.offer, at)),
  );
  return unchanged &&
    sameOffer(heldOffer(before), heldOffer(after)) &&
    sameOffer(paidOffer(before, now), paidOffer(after, now))
    ? kept
    : live;
}

/** The moment the paid plan is judged at: now, or the start of the period the fresh read shows
 * when the runtime clock is behind the provider's. */
export function paidMoment(now: string, current: SubscriptionObservation | undefined): string {
  const period = current && known(current.currentPeriod) ? current.currentPeriod.value : null;
  return period !== null && compareTime(period.startsAt, now) > 0 ? period.startsAt : now;
}

/** Facts the fresh authority must show before a plan change is considered at all, including
 * its dispatch window. Nothing else, not even the catalog, is read for a change refused here. */
export function authorityRefusal(
  binding: SubscriptionBinding | undefined,
  aggregate: SubscriptionAggregate | undefined,
  operation: PaymentOperation,
  now: string,
): PlanChangeRefusal | undefined {
  const terms = operation.planChange;
  if (
    !binding ||
    !terms ||
    aggregate?.current === undefined ||
    aggregate.current.subscriptionRef !== operation.providerSubscriptionRef ||
    aggregate.flags.some((item) => item === "conflict" || item === "incomplete_history")
  ) {
    return { kind: "refused", code: "unclassified_external_state" };
  }
  // The job runner may pick a deferred command up long after the buyer asked for it.
  return dispatchable(terms.requestedAt, now)
    ? undefined
    : { kind: "refused", code: "unavailable" };
}

/** A stored command without a valid admission time is refused rather than failing every repair
 * run. A broken runtime clock still throws instead of refusing every change. */
function dispatchable(requestedAt: unknown, now: string): boolean {
  if (typeof requestedAt !== "string") {
    return false;
  }
  try {
    exactTime(requestedAt);
  } catch {
    return false;
  }
  return within(requestedAt, now, DISPATCH_WINDOW_SECONDS);
}

/** The single-item profile Paddle can change: active, nothing scheduled, automatic collection
 * and exactly the source price. Anything else is refused before the provider is called. */
function changeablePeriod(
  current: SubscriptionObservation,
  source: OfferSnapshot,
): PlanChangeRefusal | Period {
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

/** Current catalog ranks of the plan paid for at `paidMoment` and of the target, read right
 * before dispatch. */
export type PlanChangeRanks = Readonly<{ paid: number | undefined; target: number | undefined }>;

/** Checks a plan change against the freshly acquired authority and records it on the binding.
 * The caller commits that binding with the dispatch marker under the same read set. */
export function planChangeDispatch(
  binding: SubscriptionBinding | undefined,
  aggregate: SubscriptionAggregate | undefined,
  operation: PaymentOperation,
  now: string,
  ranks: PlanChangeRanks,
): PlanChangeDispatch {
  const refusal = authorityRefusal(binding, aggregate, operation, now),
    terms = operation.planChange,
    current = aggregate?.current;
  if (refusal || !binding || !terms || !current) {
    return refusal ?? { kind: "refused", code: "unclassified_external_state" };
  }
  const held = heldOffer(binding);
  if (!samePlan(held, terms.sourceOffer)) {
    return { kind: "refused", code: "conflict" };
  }
  // Admission judged the direction on the stored binding. A renewal that moved the paid plan
  // before its webhook arrived, or a catalog that reordered plans since, can turn a downgrade
  // into an upgrade, so the rule is applied again to what is paid and ranked now.
  if (directionRefusal(terms.billing, ranks.paid, ranks.target) !== undefined) {
    return { kind: "refused", code: "conflict" };
  }
  const period = changeablePeriod(current, terms.sourceOffer);
  if ("kind" in period) {
    return period;
  }
  if (within(now, period.endsAt, PLAN_CHANGE_RENEWAL_LOCK_SECONDS)) {
    return { kind: "refused", code: "conflict", retryAt: period.endsAt };
  }
  // A scheduled renewal change means the provider already holds a price the buyer has not paid
  // for this period; prorating from it would bill the wrong difference.
  if (
    terms.billing === "prorated_now" &&
    !samePlan(paidOffer(binding, paidMoment(now, current)), held)
  ) {
    return { kind: "refused", code: "conflict" };
  }
  const history = retainedHistory(binding, period, now);
  if (
    history.filter((change) => compareTime(change.period.startsAt, period.startsAt) === 0).length >=
    CHANGES_PER_PERIOD
  ) {
    return { kind: "refused", code: "rate_limited", retryAt: period.endsAt };
  }
  const recorded = structuredClone(binding);
  recorded.planChanges = [
    ...structuredClone(history),
    {
      ...structuredClone(terms),
      operationId: operation.operationId,
      providerSubscriptionRef: current.subscriptionRef,
      period: { startsAt: period.startsAt, endsAt: period.endsAt },
    },
  ];
  return { kind: "dispatch", binding: recorded };
}
