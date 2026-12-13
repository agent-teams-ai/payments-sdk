import { assertIdentifier } from "@agent-teams/payments-core";
import type { OfferSnapshot, PaymentScope } from "@agent-teams/payments-core";
import { object, providerId } from "./provider-inputs.js";

/** A server-selected offer this adapter can sell or switch to: one Paddle price, quantity one. */
export function validatePaddleOffer(offer: OfferSnapshot, scope: PaymentScope): void {
  if (
    offer.applicationId !== scope.applicationId ||
    offer.lines.length !== 1 ||
    !["one_time", "monthly"].includes(offer.profile) ||
    !/^[A-Z]{3}$/u.test(offer.currency)
  ) {
    throw new TypeError("Unsupported offer");
  }
  const line = offer.lines[0];
  if (line === undefined || object(line)["quantity"] !== 1) {
    throw new TypeError("Unsupported quantity");
  }
  providerId(line.providerPriceRef, "pri");
  assertIdentifier(line.benefitSlotId);
  assertIdentifier(offer.offerId);
  assertIdentifier(offer.version);
}
