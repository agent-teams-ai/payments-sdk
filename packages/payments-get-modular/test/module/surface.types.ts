import {
  PaymentsConfiguration,
  paymentsConfiguration,
  paymentsGroup,
  paymentsModule,
  type PaymentsCheckout,
  type PaymentsRead,
  type PaymentsProcessing,
  type PaymentsModule,
  type PaymentsCapabilities,
} from "../../src/index.ts";
import type { PaymentRuntimeOptions } from "@agent-teams/payments-core";
import { assemblyFor } from "@get-modular/assembly";
import type { Resources, ScopeControl } from "@get-modular/resources";

/** Prepared Payments retain the public resource requirement instead of widening it to unknown. */
export async function paymentsScopeRequirement(
  resources: Resources,
  control: ScopeControl,
  options: PaymentRuntimeOptions,
): Promise<void> {
  const result = await assemblyFor<PaymentsCapabilities>().prepare({
    profileId: "test/payments-scope-types",
    modules: [paymentsGroup],
    inputs: { configuration: paymentsConfiguration },
    roots: { payments: paymentsModule },
  });
  if (result.status === "prepared") {
    const inputs = { configuration: { [PaymentsConfiguration.id]: options } };
    void result.prepared.run({ scope: resources, inputs });
    // @ts-expect-error selected Payments resources require the run scope
    void result.prepared.run({ inputs });
    // @ts-expect-error a plain object is not the authenticated Resources facet
    void result.prepared.run({ scope: {}, inputs });
    // @ts-expect-error the Host retains ScopeControl rather than passing it as Resources
    void result.prepared.run({ scope: control, inputs });
  }
}

/** Compile-time consumer boundary; intentionally never invoked by runtime tests. */
export function readFacetDoesNotCarryCommands(
  read: PaymentsRead,
  checkout: PaymentsCheckout,
  module: PaymentsModule,
): void {
  void read.readOperation({ operationId: "operation", buyerId: "buyer" });
  void checkout.startPurchase({ buyerId: "buyer", offerId: "offer", requestKey: "request" });
  // @ts-expect-error read-only consumers cannot create purchases
  void ("startPurchase" satisfies keyof PaymentsRead);
  // @ts-expect-error the Host retains resource control outside the module
  void ("control" satisfies keyof typeof module);
  // @ts-expect-error checkout consumers do not receive processing authority
  void ("processInbox" satisfies keyof PaymentsCheckout);
}

/** Audited recovery stays on the managed runtime, with read and mutation authority segregated. */
export function subscriptionSelectionSurface(
  read: PaymentsRead,
  processing: PaymentsProcessing,
  command: Parameters<PaymentsProcessing["selectSubscriptionStream"]>[0],
): void {
  void read.readSubscriptionSelection(
    command.buyerId,
    command.bindingId,
    command.providerSubscriptionRef,
  );
  void processing.selectSubscriptionStream(command);
  // @ts-expect-error read-only consumers cannot authorize a support-stream change
  void ("selectSubscriptionStream" satisfies keyof PaymentsRead);
}

/** Function properties reject implementations with stronger inbound preconditions. */
export function capabilityVariance(checkout: PaymentsCheckout, read: PaymentsRead): void {
  const strongerCheckout = (
    command: Parameters<PaymentsCheckout["startPurchase"]>[0] & { authorization: string },
  ) => checkout.startPurchase(command);
  // @ts-expect-error a replacement must accept every declared checkout command
  const invalidCheckout: PaymentsCheckout = { startPurchase: strongerCheckout };
  const narrowerRead = (buyerId: "one-authorized-buyer", intentId: string) =>
    read.readPurchase(buyerId, intentId);
  // @ts-expect-error a replacement must accept the full declared buyer identifier domain
  const invalidRead: PaymentsRead = { ...read, readPurchase: narrowerRead };
  void invalidCheckout;
  void invalidRead;
}

/** Read results are detached, deeply readonly snapshots without private publication state. */
export async function publicReadModels(read: PaymentsRead): Promise<void> {
  const purchase = await read.readPurchase("buyer", "intent");
  if (purchase !== undefined) {
    // @ts-expect-error intent custody does not escape through the read facet
    purchase.intent.transactionRefs[0] = "extra";
    const transaction = purchase.transactions[0];
    if (transaction !== undefined) {
      // @ts-expect-error aggregate publication work stays private
      void transaction.publicationRequired;
      // @ts-expect-error public evidence flags cannot mutate owner state
      transaction.flags[0] = "duplicate_initial_purchase";
    }
  }
  const selection = await read.readSubscriptionSelection("buyer", "binding", "subscription");
  if (selection !== undefined) {
    void selection.version;
    // @ts-expect-error storage read-set tuples do not cross the application boundary
    void selection.expectedReadSet;
  }
}
