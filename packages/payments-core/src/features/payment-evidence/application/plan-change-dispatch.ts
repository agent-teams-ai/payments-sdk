import type { JsonValue, OfferSnapshot, PaymentOperation } from "../domain/model.js";
import type {
  OperationCommit,
  OperationInput,
  OperationResult,
  ReductionInput,
} from "./models/payment-models.js";
import { validateOffer } from "../domain/reducer.js";
import {
  authorityRefusal,
  paidMoment,
  paidOffer,
  planChangeDispatch,
  type PlanChangeDispatch,
  type PlanChangeRanks,
} from "../domain/plan-change.js";
import type { PaymentRuntimeContext } from "./runtime-context.js";
import { subscriptionAuthority } from "./authority.js";
import { operationCommit, toResult } from "./outcomes.js";

/** Fields a subscription command adds to its dispatch marker. */
export type DispatchMarker = Readonly<{
  marker: Pick<OperationCommit, "expectedReadSet" | "subscriptionBinding">;
}>;

/** The catalog's current rank of an offer. The snapshot's rank stands in only when the catalog
 * no longer has the offer; a catalog entry without a rank, or that is not a valid offer, has
 * none. */
export async function catalogRank(
  ctx: PaymentRuntimeContext,
  offer: OfferSnapshot,
): Promise<number | undefined> {
  const current = await ctx.catalog.resolveOffer(ctx.scope, offer.offerId);
  if (!current) {
    return offer.planRank;
  }
  try {
    validateOffer(current, ctx.scope);
  } catch {
    return undefined;
  }
  return current.planRank;
}

/** Ranks for dispatch, or `undefined` when the catalog cannot be read. That is answered like a
 * failed subscription read: refused and stored, so a repair run moves on and never sends it. */
async function dispatchRanks(
  ctx: PaymentRuntimeContext,
  paid: OfferSnapshot,
  target: OfferSnapshot,
): Promise<PlanChangeRanks | undefined> {
  try {
    return { paid: await catalogRank(ctx, paid), target: await catalogRank(ctx, target) };
  } catch {
    return undefined;
  }
}

/** Plan-change preconditions read the freshly acquired authority working set and, once it and
 * the dispatch window allow the change, the current catalog ranks of the plan paid for and of
 * the target. */
async function preparePlanChange(
  ctx: PaymentRuntimeContext,
  authority: ReductionInput,
  operation: PaymentOperation,
  now: string,
): Promise<PlanChangeDispatch | undefined> {
  if (operation.kind !== "plan_change") {
    return;
  }
  const bindingId = operation.subscriptionBindingId ?? "",
    ref = operation.providerSubscriptionRef ?? "",
    binding = authority.state.subscriptionBindings[bindingId],
    aggregate = authority.state.subscriptions[ref],
    target = operation.planChange?.targetOffer;
  const refusal = authorityRefusal(binding, aggregate, operation, now);
  if (refusal || !binding || !target) {
    return refusal ?? { kind: "refused", code: "unclassified_external_state" };
  }
  const paid = paidOffer(binding, paidMoment(now, aggregate?.current)),
    ranks = await dispatchRanks(ctx, paid, target);
  return ranks
    ? planChangeDispatch(binding, aggregate, operation, now, ranks)
    : { kind: "refused", code: "unavailable" };
}

type Refusal = Extract<OperationResult<never>, { kind: "rejected" | "unsupported" }>;

/** A refused plan change is a durable answer, not a deferred command: the job runner must never
 * dispatch it later, for example once a past-due subscription recovers or a failed authority
 * read succeeds. Nothing was sent. */
async function refusePrepared(
  ctx: PaymentRuntimeContext,
  input: OperationInput,
  refusal: Refusal,
): Promise<OperationResult<JsonValue>> {
  const operation = structuredClone(input.operation);
  operation.state = "rejected";
  operation.result =
    refusal.kind === "unsupported"
      ? { kind: "unsupported", capability: refusal.capability }
      : {
          kind: "rejected",
          code: refusal.code,
          ...(refusal.retryAt === undefined ? {} : { retryAt: refusal.retryAt }),
        };
  operation.revision += 1;
  const committed = await ctx.store.commitOperation(ctx.scope, operationCommit(input, operation));
  // An unstored refusal leaves the change prepared, so the answer is `pending`, never a refusal.
  return committed.kind === "committed"
    ? toResult(operation)
    : { kind: "pending", operationId: operation.operationId };
}

/** Acquires fresh authority for a subscription command. Its read set guards the dispatch marker,
 * and a plan change is recorded on the binding in that same commit, so reduction can recognize
 * the provider's charge before the provider call returns. */
export async function subscriptionDispatch(
  ctx: PaymentRuntimeContext,
  input: OperationInput,
): Promise<OperationResult<JsonValue> | DispatchMarker> {
  if (input.operation.kind === "purchase") {
    return { marker: {} };
  }
  const authority = await subscriptionAuthority(ctx, input.operation);
  if (authority.kind !== "succeeded") {
    // A plan change answers once. Leaving it prepared after a refusal would let the job runner
    // charge the buyer later, after the Host already showed that the change did not happen.
    return input.operation.kind === "plan_change" &&
      (authority.kind === "rejected" || authority.kind === "unsupported")
      ? refusePrepared(ctx, input, authority)
      : authority;
  }
  const planChange = await preparePlanChange(ctx, authority.value, input.operation, ctx.now());
  if (planChange?.kind === "refused") {
    return refusePrepared(ctx, input, {
      kind: "rejected",
      code: planChange.code,
      ...(planChange.retryAt === undefined ? {} : { retryAt: planChange.retryAt }),
    });
  }
  return {
    marker: {
      expectedReadSet: authority.value.expected,
      ...(planChange ? { subscriptionBinding: planChange.binding } : {}),
    },
  };
}
