import type {
  AggregateIdentity,
  EvidenceMessage,
  JsonValue,
  PaymentScope,
  PlanChangeBilling,
  VerifiedInput,
} from "../domain/model.js";
import type {
  CancellationOutcome,
  CheckoutReady,
  OperationResult,
  PaymentUpdateReady,
  PlanChangeOutcome,
  ResolveUnknown,
  StartPurchase,
  VerifiedInputAdmission,
} from "./models/payment-models.js";
import type {
  PaymentOperationRead,
  PurchaseRead,
  ObservedSubscriptionRead,
  SubscriptionBindingRead,
} from "./models/read-models.js";
export type RequestCancellation = Readonly<{
  buyerId: string;
  bindingId: string;
  requestKey: string;
  timing: "now" | "period_end";
}>;
/** Moves a monthly binding to another catalog offer. Core resolves `offerId` through the Host
 * catalog and accepts `prorated_now` only for a higher `planRank` than the paid plan, and
 * `next_renewal` only for the same or a lower one. */
export type ChangePlan = Readonly<{
  buyerId: string;
  bindingId: string;
  requestKey: string;
  offerId: string;
  billing: PlanChangeBilling;
}>;
export type OpenPaymentUpdate = Readonly<{
  buyerId: string;
  bindingId: string;
  requestKey: string;
}>;
export type CreateManagementLink = Readonly<{
  buyerId: string;
  bindingId: string;
  customerAuthority: Readonly<{
    customerRef: string;
    authorizationRef: string;
  }>;
}>;
export type ManagementLink = Readonly<{
  url: string;
  expiresAt?: string;
}>;
export type SubscriptionSelection = Readonly<{
  binding: SubscriptionBindingRead;
  providerSubscriptionRef: string;
  /** Opaque optimistic version, not authority to select a stream. */
  version: string;
}>;
export type SelectSubscriptionStream = Readonly<{
  buyerId: string;
  bindingId: string;
  providerSubscriptionRef: string;
  /** Opaque optimistic version, not authority to select a stream. */
  version: string;
  actorId: string;
  auditRef: string;
  reason: string;
}>;
export type VerifiedInputResult =
  | Readonly<{
      kind: "succeeded";
      value: VerifiedInputAdmission | undefined;
    }>
  | Readonly<{
      kind: "rejected";
      code: "unavailable" | "ownership_mismatch" | "validation";
    }>;
export type PaymentRepairResult = Readonly<{
  inbox: number;
  reclassifications: number;
  publications: number;
  prepared: number;
  unknown: number;
}>;
export type PaymentStopReport = Readonly<{
  unresolvedExternalCalls: number;
  pendingWork: number;
}>;
export type PaymentLifecycle = {
  accepting: boolean;
  mutationCapacity: number;
  admittedMutations: number;
  unresolvedExternalCalls: number;
  pendingWork: number;
};
/** Provider-neutral inbound application ports. Implementations are checked against these values. */
export type PaymentsCheckout = {
  startPurchase: (command: StartPurchase) => Promise<OperationResult<CheckoutReady>>;
};
export type ReadOperation = Readonly<{ operationId: string; buyerId: string }>;
export type PaymentsRead = {
  readOperation: (query: ReadOperation) => Promise<PaymentOperationRead | undefined>;
  readPurchase: (buyerId: string, intentId: string) => Promise<PurchaseRead | undefined>;
  readObservedSubscription: (
    buyerId: string,
    bindingId: string,
  ) => Promise<ObservedSubscriptionRead | undefined>;
  readSubscriptionSelection: (
    buyerId: string,
    bindingId: string,
    providerSubscriptionRef?: string,
  ) => Promise<SubscriptionSelection | undefined>;
};
export type PaymentsManagement = {
  requestCancellation: (
    command: RequestCancellation,
  ) => Promise<OperationResult<CancellationOutcome>>;
  openPaymentUpdate: (command: OpenPaymentUpdate) => Promise<OperationResult<PaymentUpdateReady>>;
  changePlan: (command: ChangePlan) => Promise<OperationResult<PlanChangeOutcome>>;
  createManagementLink: (command: CreateManagementLink) => Promise<OperationResult<ManagementLink>>;
};
export type PaymentsProcessing = {
  /** Privileged operator/worker inspection, not exposed on the buyer read capability. */
  inspectOperation: (operationId: string) => Promise<PaymentOperationRead | undefined>;
  ingestVerifiedInput: (input: VerifiedInput) => Promise<VerifiedInputResult>;
  processInbox: (
    inputId: string,
  ) => Promise<
    "processed" | "duplicate" | "quarantined" | "conflict" | "recovery_fenced" | "missing"
  >;
  processReclassification: (
    bindingId: string,
    limit?: number,
  ) => Promise<"committed" | "conflict" | "recovery_fenced">;
  flushPublication: (
    aggregate: AggregateIdentity,
  ) => Promise<"committed" | "conflict" | "recovery_fenced" | "missing">;
  executeOperation: (operationId: string) => Promise<OperationResult<JsonValue>>;
  refreshPurchase: (buyerId: string, intentId: string) => Promise<OperationResult<number>>;
  refreshSubscription: (buyerId: string, bindingId: string) => Promise<OperationResult<number>>;
  resolveUnknownOperation: (
    command: ResolveUnknown,
  ) => Promise<OperationResult<PaymentOperationRead>>;
  selectSubscriptionStream: (
    command: SelectSubscriptionStream,
  ) => Promise<OperationResult<SubscriptionBindingRead>>;
  repair: (limit?: number) => Promise<PaymentRepairResult>;
};
export type PaymentsDelivery = {
  registerConsumer: (consumerId: string, backfill?: boolean) => Promise<void>;
  readDeliveries: (consumerId: string, limit?: number) => Promise<readonly EvidenceMessage[]>;
  acknowledgeDelivery: (
    consumerId: string,
    messageId: string,
    bodyDigest: string,
  ) => Promise<"acknowledged" | "duplicate" | "conflict">;
};
/** The plain runtime combines the same role ports and retains Host-owned lifetime control. */
export type Payments = PaymentsCheckout &
  PaymentsRead &
  PaymentsManagement &
  PaymentsProcessing &
  PaymentsDelivery & {
    scope: PaymentScope;
    stop: () => PaymentStopReport;
    drain: () => Promise<void>;
    lifecycle: () => PaymentLifecycle;
  };
