import type {
  EvidenceFlag,
  ProfileEvidenceHolds,
  TransactionAggregate,
  SubscriptionAggregate,
  PaymentState,
} from "./model.js";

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

/** retainAdverseFunding keeps `unfunded_terminal` only while every adverse fact retained for a
 * transaction says the provider collected nothing. The first funded or unqualified adverse fact
 * clears it for good. */
export function retainAdverseFunding(
  aggregate: TransactionAggregate,
  input: Readonly<{ adverseUnfunded?: true }>,
): void {
  const first = aggregate.pendingAdverse.length === 0;
  if (input.adverseUnfunded === true && (first || aggregate.flags.includes("unfunded_terminal"))) {
    flag(aggregate, "unfunded_terminal");
  } else {
    removeFlag(aggregate, "unfunded_terminal");
  }
}

/** releaseUnfundedHold drops `unfunded_terminal` for good once a provider read of the transaction
 * is processed after the unfunded fact. A late deposit can first appear as an ordinary in-flight
 * read that is not adverse. The flag only permits releasing an order, so an ambiguous later read
 * must remove it rather than leave a released order while funds are still arriving. */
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
