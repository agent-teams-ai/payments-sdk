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
 * Revision 3: the provider and store ports carry the 0.6 `VerifiedInput` and evidence flags. */
export const PaymentsConfiguration: Contract<
  "agent-teams/payments/configuration",
  PaymentRuntimeOptions,
  3
> = defineContract<PaymentRuntimeOptions>()({
  id: "agent-teams/payments/configuration",
  revision: 3,
});
export type {
  PaymentsCheckout,
  PaymentsRead,
  PaymentsManagement,
  PaymentsProcessing,
  PaymentsDelivery,
} from "@agent-teams/payments-core";

export const Checkout = defineContract<PaymentsCheckout>()({
  id: "agent-teams/payments/checkout",
  revision: 2,
});
// Read, Processing and Delivery carry the evidence flag union or VerifiedInput, which changed in 0.6.
export const Read = defineContract<PaymentsRead>()({
  id: "agent-teams/payments/read",
  revision: 4,
});
export const Management = defineContract<PaymentsManagement>()({
  id: "agent-teams/payments/management",
  revision: 2,
});
export const Processing = defineContract<PaymentsProcessing>()({
  id: "agent-teams/payments/processing",
  revision: 4,
});
export const Delivery = defineContract<PaymentsDelivery>()({
  id: "agent-teams/payments/delivery",
  revision: 2,
});
export interface PaymentsCapabilities extends CapabilitiesOf<
  | typeof PaymentsConfiguration
  | typeof Checkout
  | typeof Read
  | typeof Management
  | typeof Processing
  | typeof Delivery
> {}
