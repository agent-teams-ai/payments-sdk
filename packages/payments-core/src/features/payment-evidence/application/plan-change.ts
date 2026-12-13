import type { OfferSnapshot, PaymentOperation } from "../domain/model.js";
import type { OperationResult, PlanChangeOutcome } from "./models/payment-models.js";
import type { ChangePlan } from "./payments-api.js";
import { validateOffer } from "../domain/reducer.js";
import { directionRefusal, heldOffer, offerPrices } from "../domain/plan-change.js";
import { assertIdentifier, digest } from "../domain/values.js";
import type { PaymentRuntimeContext } from "./runtime-context.js";
import { unavailable } from "./runtime-context.js";
import { toResult } from "./outcomes.js";
import { admitAndExecute } from "./subscriptions.js";

type Refusal = Extract<OperationResult<never>, { kind: "rejected" | "unsupported" }>;

/** The target comes from the server catalog: another monthly price in the same currency. */
function targetRefusal(
  ctx: PaymentRuntimeContext,
  source: OfferSnapshot,
  target: OfferSnapshot | undefined,
): Refusal | undefined {
  if (!target) {
    return { kind: "rejected", code: "catalog_mismatch" };
  }
  try {
    validateOffer(target, ctx.scope);
  } catch {
    return { kind: "rejected", code: "catalog_mismatch" };
  }
  if (
    target.profile !== "monthly" ||
    target.fixedQuote !== undefined ||
    target.currency !== source.currency
  ) {
    return { kind: "rejected", code: "catalog_mismatch" };
  }
  return offerPrices(target) === offerPrices(source)
    ? { kind: "rejected", code: "validation" }
    : undefined;
}

/** The catalog's current rank of the plan the period is paid for, or its snapshot's rank when the
 * catalog no longer offers it. */
async function paidRank(
  ctx: PaymentRuntimeContext,
  paid: OfferSnapshot,
): Promise<number | undefined> {
  const current = await ctx.catalog.resolveOffer(ctx.scope, paid.offerId);
  try {
    if (current) {
      validateOffer(current, ctx.scope);
    }
  } catch {
    return undefined;
  }
  return current?.planRank ?? paid.planRank;
}

function unsupportedBilling(ctx: PaymentRuntimeContext, billing: unknown): Refusal | undefined {
  const supported = ctx.provider.capabilities.planChange ?? [];
  if (
    (billing !== "prorated_now" && billing !== "next_renewal") ||
    !supported.includes(billing) ||
    !ctx.provider.changePlan
  ) {
    return {
      kind: "unsupported",
      capability: `plan_change:${typeof billing === "string" ? billing : "missing"}`,
    };
  }
  return;
}

/** The stored answer for a request key: the original operation's result, or a conflict when the
 * key holds a different command. */
function replay(
  existing: PaymentOperation,
  command: ChangePlan,
): OperationResult<PlanChangeOutcome> {
  return existing.kind === "plan_change" &&
    existing.subscriptionBindingId === command.bindingId &&
    existing.planChange?.billing === command.billing &&
    existing.planChange.targetOffer.offerId === command.offerId
    ? toResult(existing)
    : { kind: "rejected", code: "conflict" };
}

/** `unavailable` is a refusal only once it is stored. A runtime that stops between admission and
 * execution leaves the change prepared, and the job runner may still send it within its
 * dispatch window, so the answer is whatever a replay of the key says, `pending` here. */
async function storedAnswer(
  ctx: PaymentRuntimeContext,
  command: ChangePlan,
  result: OperationResult<PlanChangeOutcome>,
): Promise<OperationResult<PlanChangeOutcome>> {
  if (result.kind !== "rejected" || result.code !== "unavailable") {
    return result;
  }
  const stored = await ctx.store.findRequest(ctx.scope, command.buyerId, command.requestKey);
  return stored ? replay(stored, command) : result;
}

/** Admits one idempotent plan change for the buyer's own binding. The request key returns the
 * original operation, even on a stopping runtime; a different command under the same key
 * conflicts. Provider preconditions are checked again on fresh authority right before the
 * dispatch marker. */
export async function changePlan(
  ctx: PaymentRuntimeContext,
  command: ChangePlan,
): Promise<OperationResult<PlanChangeOutcome>> {
  const { store, scope, catalog, newId, now } = ctx;
  for (const id of [command.buyerId, command.bindingId, command.requestKey, command.offerId]) {
    assertIdentifier(id);
  }
  const unsupported = unsupportedBilling(ctx, command.billing);
  if (unsupported) {
    return unsupported;
  }
  const existing = await store.findRequest(scope, command.buyerId, command.requestKey);
  if (existing) {
    return replay(existing, command);
  }
  if (!ctx.accepting) {
    return unavailable;
  }
  const subscription = await store.readSubscription(scope, command.buyerId, command.bindingId);
  const ref = subscription?.binding.selectedSubscriptionRef;
  if (!subscription || !(typeof ref === "string" && ref.length > 0)) {
    return { kind: "rejected", code: "ownership_mismatch" };
  }
  // The change starts from the price the provider holds, which a pending renewal-time change
  // may already have replaced; the paid offer is checked again right before dispatch.
  const source = heldOffer(subscription.binding),
    target = await catalog.resolveOffer(scope, command.offerId);
  const refusal = targetRefusal(ctx, source, target);
  if (refusal || !target) {
    return refusal ?? { kind: "rejected", code: "catalog_mismatch" };
  }
  const direction = directionRefusal(
    command.billing,
    await paidRank(ctx, subscription.binding.offer),
    target.planRank,
  );
  if (direction !== undefined) {
    return { kind: "rejected", code: direction };
  }
  const operation: PaymentOperation = {
    operationId: newId(),
    kind: "plan_change",
    buyerId: command.buyerId,
    requestKey: command.requestKey,
    fingerprint: digest([
      "plan_change",
      command.buyerId,
      command.bindingId,
      command.offerId,
      command.billing,
    ]),
    subscriptionBindingId: command.bindingId,
    providerSubscriptionRef: ref,
    intentId: subscription.binding.originatingIntentId,
    planChange: {
      billing: command.billing,
      sourceOffer: structuredClone(source),
      targetOffer: structuredClone(target),
      requestedAt: now(),
    },
    revision: 1,
    state: "prepared",
    attempts: [],
    audits: [],
  };
  return storedAnswer(
    ctx,
    command,
    (await admitAndExecute(ctx, operation)) as OperationResult<PlanChangeOutcome>,
  );
}
