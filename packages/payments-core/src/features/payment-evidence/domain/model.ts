import type { PaymentScope, JsonValue, Money, Period, ProviderResult } from "./value-types.js";
import type { ScanCheckpoint } from "./scan-model.js";
export type { ReconciliationQuery, ScanReadFailure, ScanCheckpoint } from "./scan-model.js";
export type {
  PaymentScope,
  JsonValue,
  Money,
  ExactTime,
  Period,
  ErrorCode,
  ProviderResult,
} from "./value-types.js";
export type OfferLine = Readonly<{
  providerPriceRef: string;
  benefitSlotId: string;
  quantity: 1;
}>;
export type OfferSnapshot = Readonly<{
  applicationId: string;
  offerId: string;
  version: string;
  policyVersion: string;
  profile: "one_time" | "monthly";
  currency: string;
  allowZeroTotal: boolean;
  lines: readonly OfferLine[];
  /** Local fixed quote, never an externally observed provider price or line. */
  fixedQuote?: Readonly<{ quoteId: string; benefitSlotId: string; amount: Money }>;
  /** Position of a monthly plan in the Host catalog, a non-negative integer: a higher rank costs
   * more. A plan change needs it on the target and on the plan the period is paid for, because
   * core holds no prices: an upgrade must be charged now and a downgrade waits for the renewal. */
  planRank?: number;
}>;
export type Field<T> =
  | Readonly<{
      presence: "known";
      value: T;
      provenance?: "observed" | "schema_assumed_null";
    }>
  | Readonly<{
      presence: "unknown";
    }>;
export type EvidenceSource = Readonly<{
  kind: "verified_webhook" | "authenticated_api";
  receiptId: string;
  representationDigest: string;
  decoderVersion: string;
  sdkVersion?: string;
  apiProfile: string;
  eventId?: string;
  eventType?: string;
  occurredAt?: string;
  stableEnvelopeDigest?: string;
  verification?: Readonly<{
    verifiedAt: string;
    endpointId: string;
    rawBodyDigest: string;
  }>;
  query?: JsonValue;
}>;
export type BillingCycle = Readonly<{
  interval: string;
  frequency: number;
}>;
/** Observation origin, subscription status/scheduled action and adjustment action/status use the
 * core-owned canonical vocabulary exported by vocabulary.ts. Adapters translate supported vendor
 * values before admission. Canonical token strings are reserved for deliberate mapping: an
 * unrecognized wire value must not become known canonical evidence through a string fallback.
 * Use Field unknown for an uninterpreted field and retain the exact raw value in the receipt.
 * Open string fields may retain unsupported values only when they cannot collide with a token.
 * Canonical token spellings and observation DTO shapes are part of the durable replay protocol. */
/** Closed adapter interpretation; the original status remains evidence, never a fallback classifier. */
export type TransactionStatusMeaning =
  | Readonly<{
      kind: "completed";
    }>
  | Readonly<{
      kind: "not_completed";
    }>
  | Readonly<{
      kind: "unsupported";
    }>;
export type CollectionMethod =
  | Readonly<{
      kind: "automatic";
    }>
  | Readonly<{
      kind: "invoice";
    }>
  | Readonly<{
      kind: "unsupported";
      value: string;
    }>;
export type SubscriptionItem = Readonly<{
  providerPriceRef: string;
  quantity: Field<number>;
  billingCycle: Field<BillingCycle | null>;
  trial: Field<boolean>;
}>;
/** Provider split of one line's `amount`, in the line currency. `subtotal` is before discount
 * and tax; for a tax-inclusive price it already excludes the included tax, so a consumer that
 * compares a line with its own price can tell tax apart from the purchased amount. */
export type LineBreakdown = Readonly<{
  subtotal: Money;
  discount: Money;
  tax: Money;
}>;
export type ProviderLine = Readonly<{
  providerLineRef: string;
  providerPriceRef: string;
  quantity: number;
  amount: Money;
  /** Absent when the provider reports no split; `amount` stays the paid line total. */
  breakdown?: LineBreakdown;
  billingCycle: Field<BillingCycle | null>;
  trial: Field<boolean>;
  proration: Field<boolean>;
  /** Paddle's proration of this line: the rate it charged and the interval it prorated. */
  prorationTerms?: ProrationTerms;
  /** The full undiscounted unit was charged or credited at the start of the billed period. */
  fullPeriodUnitCreatedAt?: string;
  period: Field<Period | null>;
}>;
export type ProrationTerms = Readonly<{ rate: string; period: Period }>;
export type TransactionObservation = Readonly<{
  kind: "transaction";
  transactionRef: string;
  version: string;
  status: string;
  statusMeaning: TransactionStatusMeaning;
  origin: Field<string>;
  customerRef: Field<string | null>;
  subscriptionRef: Field<string | null>;
  intentCorrelation: Field<string | null>;
  currency: Field<string>;
  total: Field<Money>;
  lines: Field<readonly ProviderLine[]>;
  /** Observed requested price; total is the actual collected value, not this quote. */
  fixedPrice?: Field<Money>;
  source: EvidenceSource;
}>;
export type SubscriptionObservation = Readonly<{
  kind: "subscription";
  subscriptionRef: string;
  version: string;
  status: Field<string>;
  customerRef: Field<string | null>;
  scheduledChange: Field<Readonly<{
    action: string;
    effectiveAt: string;
  }> | null>;
  currentPeriod: Field<Period | null>;
  collection: Field<CollectionMethod>;
  items: Field<readonly SubscriptionItem[]>;
  source: EvidenceSource;
}>;
export type AdjustmentObservation = Readonly<{
  kind: "adjustment";
  adjustmentRef: string;
  transactionRef: string;
  version: string;
  action: string;
  status: string;
  type?: string;
  amount: Money;
  allocations: readonly Readonly<{
    providerLineRef: string;
    amount: Money;
    providerAllocationRef?: string;
    type?: string;
    requestedAmount?: Money | null;
  }>[];
  source: EvidenceSource;
}>;
export type UnsupportedObservation = Readonly<{
  kind: "unsupported";
  reason: string;
  transactionRef?: string;
  subscriptionRef?: string;
  /** Signed routing notification, not a versioned financial observation. */
  requiresTransactionRead?: true;
  source: EvidenceSource;
}>;
export type Observation =
  | TransactionObservation
  | SubscriptionObservation
  | AdjustmentObservation
  | UnsupportedObservation;
/** The adapter assigns scope from trusted endpoint/connection configuration, never from event custom data. */
export type VerifiedInput = Readonly<{
  scope: PaymentScope;
  inputId: string;
  source: EvidenceSource;
  observation: Observation;
  retainedRepresentation: JsonValue;
  adverseTransactionRef?: string;
  /** The adapter asserts that this adverse fact is a terminal provider state that collected no
   * funds, for example a payment that expired with nothing received. It never completes or
   * clears anything; it only lets a consumer release an order that can no longer be paid. */
  adverseUnfunded?: true;
}>;
export type ObservationProjection =
  | Omit<TransactionObservation, "source">
  | Omit<SubscriptionObservation, "source">
  | Omit<AdjustmentObservation, "source">
  | Omit<UnsupportedObservation, "source">;
export type VersionedObservationProjection = Exclude<
  ObservationProjection,
  {
    kind: "unsupported";
  }
>;
export type ObjectVersionEvidence = Readonly<{
  entityKind: "transaction" | "subscription" | "adjustment";
  entityRef: string;
  seconds: string;
  fraction: string;
}> &
  (
    | Readonly<{
        kind: "certified";
        projection: VersionedObservationProjection;
        conflict: boolean;
      }>
    | Readonly<{
        kind: "held";
        reason: "version_evidence_size_limit";
      }>
  );
/** Certified event identity without retained body/SDK diagnostics; suitable for a bounded identity index. */
export type EventIdentityEvidence = Readonly<{
  provider: string;
  paymentAccountId: string;
  environment: PaymentScope["environment"];
  eventId?: string;
  eventType?: string;
  occurredAt?: string;
  rawStableEnvelopeDigest?: string;
  projection: ObservationProjection;
  routes: readonly AggregateIdentity[];
}>;
export type OperationKind = "purchase" | "cancellation" | "payment_update" | "plan_change";
/** `prorated_now` charges the prorated difference at once and switches the plan now.
 * `next_renewal` switches the provider item without billing, so the next renewal bills it. */
export type PlanChangeBilling = "prorated_now" | "next_renewal";
/** `requestedAt` is when the command was admitted; a change still unsent 15 minutes later is
 * refused instead of being sent late. */
export type PlanChangeTerms = Readonly<{
  billing: PlanChangeBilling;
  sourceOffer: OfferSnapshot;
  targetOffer: OfferSnapshot;
  requestedAt: string;
}>;
/** A plan change dispatched for a binding. `period` is the paid period it was requested in; its
 * end is where the target offer starts to renew. `confirmedVersion` is the first certified
 * subscription version that showed the target price. */
export type BindingPlanChange = PlanChangeTerms &
  Readonly<{
    operationId: string;
    providerSubscriptionRef: string;
    period: Period;
    /** Absent in legacy histories; whole-period charges require a recorded dispatch. */
    dispatchedAt?: string;
    confirmedVersion?: string;
  }>;
export type OperationState =
  | "prepared"
  | "dispatch_started"
  | "succeeded"
  | "rejected"
  | "outcome_unknown";
export type Attempt = {
  attemptId: string;
  fingerprint: string;
  dispatchedAt: string;
  providerSubscriptionRef?: string;
  observations: ProviderResult<JsonValue>[];
};
export type ResolutionAudit = Readonly<{
  actorId: string;
  auditRef: string;
  reason: string;
  acceptedDuplicateRisk: boolean;
  at: string;
  action: "keep_unknown" | "retry" | "bind_outcome";
}>;
export type PaymentOperation = {
  operationId: string;
  kind: OperationKind;
  buyerId: string;
  requestKey: string;
  fingerprint: string;
  intentId?: string;
  subscriptionBindingId?: string;
  providerSubscriptionRef?: string;
  timing?: "now" | "period_end";
  planChange?: PlanChangeTerms;
  revision: number;
  state: OperationState;
  attempts: Attempt[];
  result?: ProviderResult<JsonValue>;
  audits: ResolutionAudit[];
};
export type PurchaseIntent = {
  intentId: string;
  buyerId: string;
  requestKey: string;
  fingerprint: string;
  offer: OfferSnapshot;
  operationId: string;
  subscriptionBasisId?: string;
  transactionRefs: string[];
  createdAt: string;
};
export type TransactionBinding = {
  transactionRef: string;
  intentId: string;
  buyerId: string;
  purpose: "commercial" | "payment_method" | "recovery";
  customerRef: string | null;
};
export type SubscriptionBinding = {
  bindingId: string;
  buyerId: string;
  originatingIntentId: string;
  offer: OfferSnapshot;
  providerSubscriptionRefs: string[];
  selectedSubscriptionRef?: string;
  classificationDecision?: Readonly<{
    revision: number;
    duplicateInitialPurchase: boolean;
  }>;
  streamSelection?: Readonly<{
    actorId: string;
    auditRef: string;
    reason: string;
    at: string;
  }>;
  customerRef: string | null;
  planChanges?: BindingPlanChange[];
};
/** Immutable Published Language leaf. Schema v1 gains only the optional `planChanges`, the
 * binding's plan-change history; every other field keeps its serialized shape. */
export type SubscriptionBindingEvidence = Readonly<{
  bindingId: string;
  buyerId: string;
  originatingIntentId: string;
  offer: OfferSnapshot;
  providerSubscriptionRefs: readonly string[];
  selectedSubscriptionRef?: string;
  classificationDecision?: Readonly<{
    revision: number;
    duplicateInitialPurchase: boolean;
  }>;
  streamSelection?: Readonly<{
    actorId: string;
    auditRef: string;
    reason: string;
    at: string;
  }>;
  customerRef: string | null;
  planChanges?: readonly BindingPlanChange[];
}>;
export type CommercialClassification =
  | "one_time"
  | "initial"
  | "renewal"
  | "recovery"
  | "management"
  | "plan_change"
  | "held";
export type CompletionFact = Readonly<{
  factId: string;
  scope: PaymentScope;
  transactionRef: string;
  intentId: string;
  buyerId: string;
  subscriptionBasisId?: string;
  providerSubscriptionRef?: string;
  classification: CommercialClassification;
  offer: OfferSnapshot;
  total: Money;
  lines: readonly Readonly<{
    providerLineRef: string;
    benefitSlotId: string;
    amount: Money;
    breakdown?: LineBreakdown;
    quantity: 1;
    period?: Period;
  }>[];
  /** Present only on `plan_change`: `offer` is the target and `lines` hold its prorated charge. */
  planChange?: PlanChangeCompletion;
  source: EvidenceSource;
}>;
/** `credit` is the provider line that refunds the unused source plan in the same transaction. */
export type PlanChangeCompletion = Readonly<{
  operationId: string;
  sourceOffer: OfferSnapshot;
  rate: string;
  credit?: Readonly<{
    providerLineRef: string;
    benefitSlotId: string;
    amount: Money;
    breakdown: LineBreakdown;
  }>;
}>;
export type EvidenceFlag =
  | "pending_adverse"
  | "conflict"
  | "unsupported"
  | "incomplete"
  | "unresolved_binding"
  | "duplicate_initial_purchase"
  | "duplicate_payment"
  | "catalog_mismatch"
  | "ownership_mismatch"
  | "incomplete_history"
  | "unfunded_terminal";
export type AggregateIdentity = Readonly<{
  type: "transaction" | "subscription";
  id: string;
}>;
export type EvidenceEnvelope = Readonly<{
  envelopeVersion: 1;
  schemaVersion: 1;
  producerNamespace: string;
  scope: PaymentScope;
  aggregate: AggregateIdentity;
  revision: number;
  messageId: string;
  bodyDigest: string;
}>;
export type PaymentEvidenceChanged = EvidenceEnvelope &
  (
    | Readonly<{
        kind: "complete";
        aggregate: Readonly<{
          type: "transaction";
          id: string;
        }>;
        completion?: CompletionFact;
        adjustments: readonly AdjustmentObservation[];
        flags: readonly EvidenceFlag[];
      }>
    | Readonly<{
        kind: "held";
        reason: string;
        resolutionRef: string;
      }>
  );
export type ObservedSubscriptionEvidenceChanged = EvidenceEnvelope &
  (
    | Readonly<{
        kind: "subscription_complete";
        aggregate: Readonly<{
          type: "subscription";
          id: string;
        }>;
        binding: SubscriptionBindingEvidence;
        observation: SubscriptionObservation;
        flags: readonly EvidenceFlag[];
      }>
    | Readonly<{
        kind: "held";
        reason: string;
        resolutionRef: string;
      }>
  );
export type EvidenceMessage = PaymentEvidenceChanged | ObservedSubscriptionEvidenceChanged;
/** Current lifecycle holds are replaceable only by the current certified observation. Retained
 * flags preserve independent historical contradictions, routing and adjustment controls. */
export type ProfileEvidenceHolds = {
  currentProfileFlags?: EvidenceFlag[];
  retainedFlags?: EvidenceFlag[];
};
export type TransactionAggregate = ProfileEvidenceHolds & {
  transactionRef: string;
  revision: number;
  evidenceRevision: number;
  observations: TransactionObservation[];
  adjustments: Record<string, AdjustmentObservation>;
  pendingAdverse: string[];
  flags: EvidenceFlag[];
  completion?: CompletionFact;
  current?: TransactionObservation;
  publicationRequired: boolean;
};
export type SubscriptionAggregate = ProfileEvidenceHolds & {
  subscriptionRef: string;
  revision: number;
  evidenceRevision: number;
  current?: SubscriptionObservation;
  lastKnown?: SubscriptionObservation;
  flags: EvidenceFlag[];
  publicationRequired: boolean;
};
export type InboxRecord = {
  input: VerifiedInput;
  state: "pending" | "processed" | "quarantined";
  conflict: boolean;
  attempts: number;
  issue?: string;
};
export type Delivery = {
  consumerId: string;
  messageId: string;
  acknowledged: boolean;
  attempts: number;
};
/** A core decision changes independently of provider evidence. Cursor processing only wakes bounded
 * structural dependents; their ordinary publication reduction applies the current decision. */
export type SubscriptionReclassification = {
  bindingId: string;
  decisionRevision: number;
  afterTransactionRef?: string;
  complete: boolean;
};
/** Bounded payment-owner working set. Adapters isolate readers and persist only its exact read-set records. */
export type PaymentState = {
  revision: number;
  recoveryFenced: boolean;
  intents: Record<string, PurchaseIntent>;
  operations: Record<string, PaymentOperation>;
  requestKeys: Record<string, string>;
  bindings: Record<string, TransactionBinding>;
  subscriptionBindings: Record<string, SubscriptionBinding>;
  reclassifications: Record<string, SubscriptionReclassification>;
  transactions: Record<string, TransactionAggregate>;
  subscriptions: Record<string, SubscriptionAggregate>;
  versionEvidence: Record<string, ObjectVersionEvidence>;
  inbox: Record<string, InboxRecord>;
  evidence: Record<string, EvidenceMessage>;
  deliveries: Record<string, Delivery>;
  consumers: string[];
  scans: Record<string, ScanCheckpoint>;
  issues: string[];
};
/** A bounded owner-local working set, never a complete scope ledger. Missing rows carry revision null. */
