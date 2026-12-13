import type { Paddle, UpdateSubscriptionRequestBody } from "@paddle/paddle-node-sdk";
import { assertIdentifier } from "@agent-teams/payments-core";
import type {
  OfferSnapshot,
  PaymentScope,
  PlanChangeBilling,
  PlanChangeOutcome,
} from "@agent-teams/payments-core";
import type { ProviderResult } from "@agent-teams/payments-core/provider";
import { translatePaddleError } from "./errors.js";
import { validatePaddleOffer } from "./offers.js";
import { object, providerId } from "./provider-inputs.js";

export type PaddlePlanChange = Readonly<{
  subscriptionRef: string;
  billing: PlanChangeBilling;
  targetOffer: OfferSnapshot;
  attemptId: string;
}>;

/** Paddle replaces every item with the list it receives, so the single target item is sent. An
 * immediate change bills the prorated difference and, with `prevent_change`, is not applied when
 * that payment fails. A renewal change switches the item without billing; the next renewal bills
 * the target price. */
function updateBody(billing: PlanChangeBilling, priceRef: string): UpdateSubscriptionRequestBody {
  const items = [{ priceId: priceRef, quantity: 1 }];
  return billing === "prorated_now"
    ? { items, prorationBillingMode: "prorated_immediately", onPaymentFailure: "prevent_change" }
    : { items, prorationBillingMode: "do_not_bill" };
}

export async function changePaddlePlan(
  sdk: Paddle,
  scope: PaymentScope,
  input: PaddlePlanChange,
): Promise<ProviderResult<PlanChangeOutcome>> {
  try {
    providerId(input.subscriptionRef, "sub");
    assertIdentifier(input.attemptId);
  } catch {
    return { kind: "rejected", code: "validation" };
  }
  let priceRef: string;
  try {
    validatePaddleOffer(input.targetOffer, scope);
    priceRef = providerId(input.targetOffer.lines[0]?.providerPriceRef, "pri");
  } catch {
    return { kind: "rejected", code: "catalog_mismatch" };
  }
  const billing = object(input)["billing"];
  if (input.targetOffer.profile !== "monthly") {
    return { kind: "rejected", code: "catalog_mismatch" };
  }
  if (billing !== "prorated_now" && billing !== "next_renewal") {
    return { kind: "unsupported", capability: "plan_change_billing" };
  }
  try {
    const result = await sdk.subscriptions.update(
      input.subscriptionRef,
      updateBody(billing, priceRef),
    );
    const item = result.items.length === 1 ? result.items[0] : undefined;
    // Only the requested single item proves the change; anything else may still have applied.
    if (
      result.id !== input.subscriptionRef ||
      item === undefined ||
      item.price.id !== priceRef ||
      item.quantity !== 1
    ) {
      return { kind: "outcome_unknown" };
    }
    return { kind: "succeeded", value: { billing, providerPriceRef: priceRef } };
  } catch (error) {
    return translatePaddleError(error, true);
  }
}
