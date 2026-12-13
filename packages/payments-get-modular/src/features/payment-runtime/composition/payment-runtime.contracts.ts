import type {
  PaymentRuntimeOptions,
  PaymentsCheckout,
  PaymentsRead,
  PaymentsManagement,
  PaymentsProcessing,
  PaymentsDelivery,
} from "@agent-teams/payments-core";
import { defineContract, type Contract, type CapabilitiesOf } from "@get-modular/assembly";

/** Per-run, trusted Host configuration. Provider, store and pool ownership stays with the Host.
 * Revision 4: the provider and store ports carry `VerifiedInput` lines with the optional tax split.
 * Revision 5: they also carry the optional `changePlan` provider method and plan-change
 * operation and binding records. */
export const PaymentsConfiguration: Contract<
  "agent-teams/payments/configuration",
  PaymentRuntimeOptions,
  5
> = defineContract<PaymentRuntimeOptions>()({
  id: "agent-teams/payments/configuration",
  revision: 5,
});
export type {
  PaymentsCheckout,
  PaymentsRead,
  PaymentsManagement,
  PaymentsProcessing,
  PaymentsDelivery,
} from "@agent-teams/payments-core";

// Checkout and Management results carry `ErrorCode`, which gained `payment_declined` after 0.7;
// Management also gained `changePlan`.
export const Checkout = defineContract<PaymentsCheckout>()({
  id: "agent-teams/payments/checkout",
  revision: 3,
});
// Read, Processing and Delivery carry provider lines or completion facts, which gained the
// optional line tax split in 0.7 and the `plan_change` classification after 0.7.
export const Read = defineContract<PaymentsRead>()({
  id: "agent-teams/payments/read",
  revision: 6,
});
export const Management = defineContract<PaymentsManagement>()({
  id: "agent-teams/payments/management",
  revision: 3,
});
export const Processing = defineContract<PaymentsProcessing>()({
  id: "agent-teams/payments/processing",
  revision: 6,
});
export const Delivery = defineContract<PaymentsDelivery>()({
  id: "agent-teams/payments/delivery",
  revision: 4,
});
export interface PaymentsCapabilities extends CapabilitiesOf<
  | typeof PaymentsConfiguration
  | typeof Checkout
  | typeof Read
  | typeof Management
  | typeof Processing
  | typeof Delivery
> {}
