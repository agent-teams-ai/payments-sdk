import type {
  EvidenceFlag,
  ProfileEvidenceHolds,
  TransactionAggregate,
  SubscriptionAggregate,
  PaymentState,
} from "./model.js";
import { compareTime } from "./values.js";

type FlaggedEvidence = ProfileEvidenceHolds & { flags: EvidenceFlag[] };

export function flag(target: FlaggedEvidence, value: EvidenceFlag): void {
  if (target.retainedFlags && !target.retainedFlags.includes(value)) {
    target.retainedFlags.push(value);
  }
  if (!target.flags.includes(value)) {
    target.flags.push(value);
  }
}

export function removeFlag(target: FlaggedEvidence, value: EvidenceFlag): void {
  if (target.retainedFlags) {
    target.retainedFlags = target.retainedFlags.filter((item) => item !== value);
  }
  target.flags = target.flags.filter(
    (item) => item !== value || target.currentProfileFlags?.includes(item) === true,
  );
}

export function setCurrentProfileFlags(target: FlaggedEvidence, flags: EvidenceFlag[]): void {
  // Existing persisted flags and independently added controls remain historical. A matching
  // historical flag must survive even when a current profile hold with the same name resolves.
  target.retainedFlags = [
    ...new Set([
      ...(target.retainedFlags ?? []),
      ...target.flags.filter((item) => !(target.currentProfileFlags?.includes(item) === true)),
    ]),
  ];
  target.currentProfileFlags = [...new Set(flags)];
  target.flags = [...new Set([...target.retainedFlags, ...target.currentProfileFlags])];
}

/** newestKnownFact reports whether an adverse fact is at least as new as every provider read
 * already reduced for the transaction. A fact without a valid provider time is not newer than an
 * existing read, so a stale unfunded notice cannot hide funds an earlier-processed read showed. */
function newestKnownFact(
  aggregate: TransactionAggregate,
  occurredAt: string | undefined,
): boolean {
  if (aggregate.current === undefined) {
    return true;
  }
  if (occurredAt === undefined) {
    return false;
  }
  try {
    return compareTime(occurredAt, aggregate.current.version) >= 0;
  } catch {
    return false;
  }
}

/** retainAdverseFunding keeps `unfunded_terminal` only while every adverse fact retained for a
 * transaction says the provider collected nothing and no newer provider read was reduced before
 * it. The first funded, unqualified or stale adverse fact clears it for good. */
export function retainAdverseFunding(
  aggregate: TransactionAggregate,
  input: Readonly<{ adverseUnfunded?: true; source: Readonly<{ occurredAt?: string }> }>,
): void {
  const first = aggregate.pendingAdverse.length === 0;
  if (
    input.adverseUnfunded === true &&
    newestKnownFact(aggregate, input.source.occurredAt) &&
    (first || aggregate.flags.includes("unfunded_terminal"))
  ) {
    flag(aggregate, "unfunded_terminal");
  } else {
    removeFlag(aggregate, "unfunded_terminal");
  }
}

/** releaseUnfundedHold drops `unfunded_terminal` for good. A late deposit can first appear as an
 * ordinary in-flight input that is not adverse. The flag only permits releasing an order, so an
 * ambiguous later input must remove it rather than leave a released order while funds are still
 * arriving. Removing it never grants anything and leaves `pending_adverse` untouched. */
export function releaseUnfundedHold(state: PaymentState, ref: string): void {
  const aggregate = state.transactions[ref];
  if (aggregate?.flags.includes("unfunded_terminal") === true) {
    removeFlag(aggregate, "unfunded_terminal");
    aggregate.revision += 1;
    aggregate.publicationRequired = true;
  }
}

/** transactionFlags lists the flags a transaction publishes. A completion or adjustment proves
 * collected funds, so `unfunded_terminal` is never published next to one. */
export function transactionFlags(aggregate: TransactionAggregate): EvidenceFlag[] {
  const flags = [...aggregate.flags];
  if (aggregate.pendingAdverse.length > 0 && !flags.includes("pending_adverse")) {
    flags.push("pending_adverse");
  }
  const funded =
    aggregate.completion !== undefined || Object.keys(aggregate.adjustments).length > 0;
  return funded || aggregate.pendingAdverse.length === 0
    ? flags.filter((item) => item !== "unfunded_terminal")
    : flags;
}

export function transactionAggregate(state: PaymentState, ref: string): TransactionAggregate {
  return (state.transactions[ref] ??= {
    transactionRef: ref,
    revision: 0,
    evidenceRevision: 0,
    observations: [],
    adjustments: {},
    pendingAdverse: [],
    flags: [],
    publicationRequired: false,
  });
}

export function subscriptionAggregate(state: PaymentState, ref: string): SubscriptionAggregate {
  return (state.subscriptions[ref] ??= {
    subscriptionRef: ref,
    revision: 0,
    evidenceRevision: 0,
    flags: [],
    publicationRequired: false,
  });
}
