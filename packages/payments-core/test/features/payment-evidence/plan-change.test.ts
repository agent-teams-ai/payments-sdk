import assert from "node:assert/strict";
import test from "node:test";
import {
  canonicalJson,
  createPayments,
  digest,
  money,
  type EvidenceFlag,
  type EvidenceSource,
  type Field,
  type Observation,
  type OfferSnapshot,
  type PaymentScope,
  type Period,
  type PlanChangeOutcome,
  type ProviderLine,
  type SubscriptionObservation,
  type TransactionObservation,
  type VerifiedInput,
} from "../../../src/index.ts";
import { type PaymentProvider, type ProviderResult } from "../../../src/provider.ts";
import { MemoryPaymentStore } from "../../../src/memory.ts";

const scope: PaymentScope = {
  applicationId: "app-a",
  provider: "fake",
  paymentAccountId: "merchant",
  environment: "sandbox",
};
const yes = <T>(value: T): Field<T> => ({ presence: "known", value });
const unknown = { presence: "unknown" } as const;
const monthly = yes({ interval: "month", frequency: 1 });
const previous: Period = { startsAt: "2025-12-01T00:00:00Z", endsAt: "2026-01-01T00:00:00Z" };
const period: Period = { startsAt: "2026-01-01T00:00:00Z", endsAt: "2026-02-01T00:00:00Z" };
const nextPeriod: Period = { startsAt: "2026-02-01T00:00:00Z", endsAt: "2026-03-01T00:00:00Z" };
const midPeriod = "2026-01-16T12:00:00Z";
const remainder: Period = { startsAt: midPeriod, endsAt: period.endsAt };
const prices = { basic: "1000", pro: "2000" } as const;
type Plan = keyof typeof prices;
type ChangeCommand = Parameters<NonNullable<PaymentProvider["changePlan"]>>[0];

function source(id: string): EvidenceSource {
  return {
    kind: "authenticated_api",
    receiptId: id,
    representationDigest: digest(id),
    decoderVersion: "1",
    apiProfile: "fake-v1",
  };
}
function offer(plan: Plan): OfferSnapshot {
  return {
    applicationId: "app-a",
    offerId: plan,
    version: "v1",
    policyVersion: "policy-v1",
    currency: "USD",
    profile: "monthly",
    allowZeroTotal: false,
    lines: [{ providerPriceRef: `price-${plan}`, benefitSlotId: `benefit-${plan}`, quantity: 1 }],
  };
}
function input(observation: Observation): VerifiedInput {
  return {
    scope,
    inputId: observation.source.receiptId,
    source: observation.source,
    observation,
    retainedRepresentation: JSON.parse(
      canonicalJson(observation),
    ) as VerifiedInput["retainedRepresentation"],
  };
}
/** An authenticated read retains a digest-bound projection, as acquired provider reads do. */
function acquired(observation: SubscriptionObservation): VerifiedInput {
  const { source: original, ...projection } = observation;
  const retainedRepresentation = {
    representationKind: "fake_mapped_receipt",
    projection: JSON.parse(canonicalJson(projection)) as VerifiedInput["retainedRepresentation"],
  };
  const acquiredSource = {
    ...original,
    kind: "authenticated_api" as const,
    representationDigest: digest(retainedRepresentation),
  };
  return {
    scope,
    inputId: acquiredSource.receiptId,
    source: acquiredSource,
    observation: { ...observation, source: acquiredSource },
    retainedRepresentation,
  };
}
function line(ref: string, plan: Plan, linePeriod: Period): ProviderLine {
  return {
    providerLineRef: ref,
    providerPriceRef: `price-${plan}`,
    quantity: 1,
    amount: money("USD", prices[plan]),
    billingCycle: monthly,
    trial: yes(false),
    proration: yes(false),
    period: yes(linePeriod),
  };
}
function transaction(
  ref: string,
  receipt: string,
  lines: readonly ProviderLine[],
  extra: Partial<TransactionObservation> = {},
): TransactionObservation {
  const total = lines.reduce((sum, item) => sum + BigInt(item.amount.minorUnits), 0n);
  return {
    kind: "transaction",
    transactionRef: ref,
    version: "2026-01-16T12:00:01Z",
    status: "completed",
    statusMeaning: { kind: "completed" },
    origin: yes("subscription_recurring"),
    customerRef: yes("payer"),
    subscriptionRef: yes("sub-a"),
    intentCorrelation: unknown,
    currency: yes("USD"),
    total: yes(money("USD", total.toString())),
    lines: yes(lines),
    source: source(receipt),
    ...extra,
  };
}
type Split = Readonly<{ subtotal: string; tax: string; amount?: string }>;
function prorated(
  ref: string,
  plan: Plan,
  quantity: 1 | -1,
  split: Split,
  terms = { rate: "0.5", period: remainder },
): ProviderLine {
  const amount = split.amount ?? (BigInt(split.subtotal) + BigInt(split.tax)).toString();
  return {
    ...line(ref, plan, terms.period),
    quantity,
    amount: money("USD", amount),
    breakdown: {
      subtotal: money("USD", split.subtotal),
      discount: money("USD", "0"),
      tax: money("USD", split.tax),
    },
    proration: yes(true),
    prorationTerms: terms,
  };
}
// Upgrade basic (10.00) to pro (20.00) halfway through, 20% tax on top: the target is charged
// 10.00 + 2.00 and the unused half of basic is credited 5.00 + 1.00.
const upgradeCharge = () => prorated("charge", "pro", 1, { subtotal: "1000", tax: "200" });
const upgradeCredit = () => prorated("credit", "basic", -1, { subtotal: "-500", tax: "-100" });
function upgrade(
  ref: string,
  receipt: string,
  lines: readonly ProviderLine[] = [upgradeCharge(), upgradeCredit()],
  extra: Partial<TransactionObservation> = {},
): TransactionObservation {
  return transaction(ref, receipt, lines, { origin: yes("subscription_update"), ...extra });
}

function setup() {
  const store = new MemoryPaymentStore();
  let counter = 0,
    reads = 0,
    clock = midPeriod;
  const remote = {
    price: "price-basic",
    status: "active",
    version: "2026-01-01T00:00:00.000001Z",
    period,
  };
  const commands: ChangeCommand[] = [];
  let readFault: ProviderResult<VerifiedInput> | undefined;
  const apply = (command: ChangeCommand): ProviderResult<PlanChangeOutcome> => {
    remote.price = command.targetOffer.lines[0]?.providerPriceRef ?? "";
    remote.version = `${clock.replace(/Z$/u, "")}.${String(commands.length).padStart(6, "0")}Z`;
    return {
      kind: "succeeded",
      value: { billing: command.billing, providerPriceRef: remote.price },
    };
  };
  let respond = async (command: ChangeCommand) => apply(command);
  const subscription = (receipt: string): SubscriptionObservation => ({
    kind: "subscription",
    subscriptionRef: "sub-a",
    version: remote.version,
    status: yes(remote.status),
    customerRef: yes("payer"),
    scheduledChange: yes(null),
    currentPeriod: yes(remote.period),
    collection: yes({ kind: "automatic" }),
    items: yes([
      {
        providerPriceRef: remote.price,
        quantity: yes(1),
        billingCycle: monthly,
        trial: yes(false),
      },
    ]),
    source: source(receipt),
  });
  const provider: PaymentProvider = {
    scope,
    capabilities: {
      checkout: true,
      transactionRead: true,
      subscriptionRead: true,
      cancellation: [],
      planChange: ["prorated_now", "next_renewal"],
      paymentUpdate: false,
      customerManagement: false,
    },
    createCheckout: async (command) => ({
      kind: "succeeded",
      value: { intentId: command.intentId, transactionRef: "initial", checkout: { token: "t" } },
    }),
    readTransaction: async () => ({ kind: "unsupported", capability: "test-read" }),
    readSubscription: async () => ({ kind: "succeeded", value: subscription("read") }),
    readSubscriptionInput: async () =>
      readFault ?? {
        kind: "succeeded",
        value: acquired(subscription(`authority-${++reads}`)),
      },
    changePlan: (command) => {
      commands.push(command);
      return respond(command);
    },
  };
  const offers: Record<string, OfferSnapshot> = { basic: offer("basic"), pro: offer("pro") };
  const payments = createPayments({
    scope,
    producerNamespace: "payments",
    provider,
    store,
    catalog: { resolveOffer: async (_scope, offerId) => offers[offerId] },
    now: () => clock,
    newId: () => `id-${++counter}`,
    operationTimeoutMs: 1000,
  });
  return {
    payments,
    store,
    offers,
    remote,
    commands,
    apply,
    subscription,
    setClock: (value: string) => {
      clock = value;
    },
    failReads: (fault?: ProviderResult<VerifiedInput>) => {
      readFault = fault;
    },
    respond: (handler: (command: ChangeCommand) => Promise<ProviderResult<PlanChangeOutcome>>) => {
      respond = handler;
    },
  };
}
type Context = ReturnType<typeof setup>;
async function observe(context: Context, observation: Observation) {
  assert.equal((await context.payments.ingestVerifiedInput(input(observation))).kind, "succeeded");
  assert.equal(await context.payments.processInbox(observation.source.receiptId), "processed");
}
async function subscribed(plan: Plan) {
  const context = setup();
  context.remote.price = `price-${plan}`;
  const checkout = await context.payments.startPurchase({
    buyerId: "buyer",
    offerId: plan,
    requestKey: "purchase",
  });
  assert.equal(checkout.kind, "succeeded");
  await observe(
    context,
    transaction("initial", "initial", [line("line-initial", plan, previous)], {
      origin: yes("api"),
      version: "2025-12-01T00:00:00Z",
    }),
  );
  const intentId = checkout.value.intentId;
  const bindingId = (await context.payments.readPurchase("buyer", intentId))?.intent
    .subscriptionBasisId;
  assert.ok(typeof bindingId === "string" && bindingId.length > 0);
  const change = (requestKey: string, target: Plan, billing: "prorated_now" | "next_renewal") =>
    context.payments.changePlan({
      buyerId: "buyer",
      bindingId,
      requestKey,
      offerId: target,
      billing,
    });
  const purchased = async (ref: string) =>
    (await context.payments.readPurchase("buyer", intentId))?.transactions.find(
      (item) => item.transactionRef === ref,
    );
  const binding = async () =>
    (await context.store.readSubscription(scope, "buyer", bindingId))?.binding;
  return { ...context, intentId, bindingId, change, purchased, binding };
}
async function settled(condition: () => boolean) {
  for (let turn = 0; turn < 100 && !condition(); turn += 1) {
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  }
  assert.ok(condition());
}

void test("an immediate upgrade completes once, even when its charge arrives before the provider reply", async () => {
  const context = await subscribed("basic");
  await context.payments.registerConsumer("grants");
  let release!: () => void;
  const replied = new Promise<void>((resolve) => {
    release = resolve;
  });
  context.respond(async (command) => {
    const result = context.apply(command);
    await replied;
    return result;
  });
  const pending = context.change("upgrade", "pro", "prorated_now");
  await settled(() => context.commands.length === 1);
  // The dispatch marker already recorded the change, so the racing webhook classifies.
  await observe(context, upgrade("change-tx", "change-webhook"));
  release();
  const outcome = { billing: "prorated_now", providerPriceRef: "price-pro" };
  assert.deepEqual(await pending, { kind: "succeeded", value: outcome });
  await observe(context, upgrade("change-tx", "change-read"));
  await observe(context, upgrade("change-tx", "change-webhook-redelivery"));

  const completion = (await context.purchased("change-tx"))?.completion;
  assert.ok(completion);
  assert.equal(completion.classification, "plan_change");
  assert.equal(completion.offer.offerId, "pro");
  assert.deepEqual(completion.total, money("USD", "600"));
  assert.deepEqual(completion.lines, [
    {
      providerLineRef: "charge",
      benefitSlotId: "benefit-pro",
      amount: money("USD", "1200"),
      breakdown: {
        subtotal: money("USD", "1000"),
        discount: money("USD", "0"),
        tax: money("USD", "200"),
      },
      quantity: 1,
      period: remainder,
    },
  ]);
  assert.equal(completion.planChange?.sourceOffer.offerId, "basic");
  assert.equal(completion.planChange.rate, "0.5");
  assert.deepEqual(completion.planChange.credit?.amount, money("USD", "-600"));
  assert.deepEqual(completion.planChange.credit.breakdown.subtotal, money("USD", "-500"));
  const facts = (await context.payments.readDeliveries("grants")).flatMap((message) =>
    message.kind === "complete" && message.completion?.transactionRef === "change-tx"
      ? [message.completion.factId]
      : [],
  );
  assert.ok(facts.length > 0);
  assert.equal(new Set(facts).size, 1, "redeliveries publish one completion fact");

  // The request key is the idempotency key: the same command replays, a different one conflicts.
  assert.deepEqual(await context.change("upgrade", "pro", "prorated_now"), {
    kind: "succeeded",
    value: outcome,
  });
  assert.deepEqual(await context.change("upgrade", "pro", "next_renewal"), {
    kind: "rejected",
    code: "conflict",
  });
  assert.equal(context.commands.length, 1);
});

void test("subscription updates confirm the change in any order and a stale read cannot revert it", async () => {
  const context = await subscribed("basic");
  assert.equal((await context.change("upgrade", "pro", "prorated_now")).kind, "succeeded");
  const pending = await context.binding();
  assert.equal(pending?.offer.offerId, "basic", "the provider reply alone moves nothing");
  assert.equal(pending.planChanges?.[0]?.confirmedVersion, undefined);

  await observe(context, context.subscription("updated"));
  const confirmed = await context.binding();
  assert.equal(confirmed?.offer.offerId, "pro");
  assert.equal(confirmed.planChanges?.[0]?.confirmedVersion, context.remote.version);
  await observe(context, {
    ...context.subscription("stale"),
    version: "2026-01-01T00:00:00.000001Z",
    items: yes([
      {
        providerPriceRef: "price-basic",
        quantity: yes(1),
        billingCycle: monthly,
        trial: yes(false),
      },
    ]),
  });
  assert.equal((await context.binding())?.offer.offerId, "pro");
  const observed = (await context.payments.readObservedSubscription("buyer", context.bindingId))
    ?.observations[0];
  assert.ok(observed);
  assert.ok(!observed.flags.includes("catalog_mismatch"));

  await observe(context, upgrade("change-tx", "after-confirmation"));
  assert.equal((await context.purchased("change-tx"))?.completion?.classification, "plan_change");
  // The next renewal bills the new plan for the whole period.
  await observe(
    context,
    transaction("renewal-feb", "renewal-feb", [line("line-feb", "pro", nextPeriod)], {
      version: "2026-02-01T00:00:01Z",
    }),
  );
  assert.equal((await context.purchased("renewal-feb"))?.completion?.offer.offerId, "pro");
});

void test("a renewal-time downgrade keeps the paid plan until the period ends", async () => {
  const context = await subscribed("pro");
  assert.deepEqual(await context.change("downgrade", "basic", "next_renewal"), {
    kind: "succeeded",
    value: { billing: "next_renewal", providerPriceRef: "price-basic" },
  });
  await observe(context, context.subscription("downgraded"));
  const downgraded = await context.binding();
  assert.equal(downgraded?.planChanges?.[0]?.confirmedVersion, context.remote.version);
  assert.equal(downgraded.offer.offerId, "pro", "the paid plan stays until the period ends");

  // The current period was paid for pro, so prorating from basic would bill the wrong difference.
  assert.deepEqual(await context.change("upgrade-back", "pro", "prorated_now"), {
    kind: "rejected",
    code: "conflict",
  });
  assert.equal(context.commands.length, 1);

  // A late copy of the January renewal still completes at the plan it billed.
  await observe(
    context,
    transaction("renewal-jan", "renewal-jan", [line("line-jan", "pro", period)], {
      version: "2026-01-01T00:00:01Z",
    }),
  );
  assert.equal((await context.purchased("renewal-jan"))?.completion?.offer.offerId, "pro");
  await observe(
    context,
    transaction("renewal-feb", "renewal-feb", [line("line-feb", "basic", nextPeriod)], {
      version: "2026-02-01T00:00:01Z",
    }),
  );
  const february = (await context.purchased("renewal-feb"))?.completion;
  assert.equal(february?.offer.offerId, "basic");
  assert.deepEqual(february.total, money("USD", "1000"));
  await observe(context, {
    ...context.subscription("february"),
    version: "2026-02-01T00:00:02Z",
    currentPeriod: yes(nextPeriod),
  });
  assert.equal((await context.binding())?.offer.offerId, "basic");
});

void test("an upgrade scheduled for the renewal grants nothing before the renewal pays it", async () => {
  const context = await subscribed("basic");
  assert.equal((await context.change("later", "pro", "next_renewal")).kind, "succeeded");
  await observe(context, context.subscription("scheduled-upgrade"));
  const scheduled = await context.binding();
  assert.equal(scheduled?.planChanges?.[0]?.confirmedVersion, context.remote.version);
  assert.equal(scheduled.offer.offerId, "basic", "nothing was paid for pro in this period");
  const observed = (await context.payments.readObservedSubscription("buyer", context.bindingId))
    ?.observations[0];
  assert.ok(observed);
  assert.ok(!observed.flags.includes("catalog_mismatch"));

  // No immediate charge was requested, so a subscription_update charge cannot complete it.
  await observe(context, upgrade("unrequested", "unrequested"));
  const unrequested = await context.purchased("unrequested");
  assert.ok(unrequested);
  assert.equal(unrequested.completion, undefined);
  assert.ok(unrequested.flags.includes("unsupported"));
  // Prorating now from a plan the period did not pay for would bill the wrong difference.
  context.offers["ultra"] = {
    ...offer("pro"),
    offerId: "ultra",
    lines: [{ providerPriceRef: "price-ultra", benefitSlotId: "benefit-ultra", quantity: 1 }],
  };
  assert.deepEqual(
    await context.payments.changePlan({
      buyerId: "buyer",
      bindingId: context.bindingId,
      requestKey: "ultra-now",
      offerId: "ultra",
      billing: "prorated_now",
    }),
    { kind: "rejected", code: "conflict" },
  );
  assert.equal(context.commands.length, 1);

  // The renewal bills pro in full, and only then is pro the paid plan.
  await observe(
    context,
    transaction("renewal-feb", "renewal-feb", [line("line-feb", "pro", nextPeriod)], {
      version: "2026-02-01T00:00:01Z",
    }),
  );
  assert.equal((await context.purchased("renewal-feb"))?.completion?.offer.offerId, "pro");
  await observe(context, {
    ...context.subscription("february"),
    version: "2026-02-01T00:00:02Z",
    currentPeriod: yes(nextPeriod),
  });
  assert.equal((await context.binding())?.offer.offerId, "pro");
});

void test("refused preconditions never reach the provider and stay refused", async () => {
  const context = await subscribed("basic");
  assert.deepEqual(
    await context.payments.changePlan({
      buyerId: "intruder",
      bindingId: context.bindingId,
      requestKey: "foreign",
      offerId: "pro",
      billing: "prorated_now",
    }),
    { kind: "rejected", code: "ownership_mismatch" },
  );
  assert.deepEqual(await context.change("same-plan", "basic", "prorated_now"), {
    kind: "rejected",
    code: "validation",
  });

  context.remote.status = "past_due";
  context.remote.version = "2026-01-10T00:00:00Z";
  assert.deepEqual(await context.change("past-due", "pro", "prorated_now"), {
    kind: "rejected",
    code: "conflict",
  });
  context.remote.status = "active";
  context.remote.version = "2026-01-11T00:00:00Z";
  const refused = await context.store.findRequest(scope, "buyer", "past-due");
  assert.equal(refused?.state, "rejected");
  // A recovered subscription does not turn the stored refusal into a late dispatch.
  assert.deepEqual(await context.payments.executeOperation(refused.operationId), {
    kind: "rejected",
    code: "conflict",
  });
  assert.equal((await context.binding())?.planChanges, undefined);

  // Paddle refuses item changes in the last 30 minutes before renewal.
  context.setClock("2026-01-31T23:30:00Z");
  assert.deepEqual(await context.change("locked", "pro", "prorated_now"), {
    kind: "rejected",
    code: "conflict",
    retryAt: period.endsAt,
  });
  assert.equal(context.commands.length, 0);
  context.setClock("2026-01-31T23:29:59Z");
  assert.equal((await context.change("just-in-time", "pro", "prorated_now")).kind, "succeeded");
  assert.equal(context.commands.length, 1);
});

void test("an answered plan change is never charged later by the job runner", async () => {
  const context = await subscribed("basic");
  // The fresh authority read fails, so the Host tells the buyer the change did not happen.
  context.failReads({ kind: "outcome_unknown" });
  assert.deepEqual(await context.change("read-failed", "pro", "prorated_now"), {
    kind: "rejected",
    code: "unavailable",
  });
  context.failReads();
  assert.equal((await context.store.findRequest(scope, "buyer", "read-failed"))?.state, "rejected");
  assert.equal((await context.payments.repair(10)).prepared, 0);
  assert.equal(context.commands.length, 0);

  // A command a lost race leaves prepared is sent only within its dispatch window.
  const failDispatchMarker = (kind: "conflict" | "recovery_fenced") => {
    const begin = context.store.beginExternalDispatch.bind(context.store);
    context.store.beginExternalDispatch = async () => {
      context.store.beginExternalDispatch = begin;
      return { kind };
    };
  };
  failDispatchMarker("conflict");
  const late = await context.change("late", "pro", "prorated_now");
  assert.ok(late.kind === "pending");
  context.setClock("2026-01-16T12:15:01Z");
  assert.equal((await context.payments.repair(10)).prepared, 1);
  assert.equal(context.commands.length, 0);
  assert.deepEqual(await context.payments.executeOperation(late.operationId), {
    kind: "rejected",
    code: "unavailable",
  });
  // A fenced dispatch marker also leaves the change prepared, so the Host hears `pending`, not
  // an `unavailable` that would look like a refusal while the job runner may still send it.
  failDispatchMarker("recovery_fenced");
  const prompt = await context.change("prompt", "pro", "prorated_now");
  assert.ok(prompt.kind === "pending");
  failDispatchMarker("recovery_fenced");
  assert.deepEqual(await context.payments.executeOperation(prompt.operationId), prompt);
  // A refusal the store did not take is no answer either: the change stays prepared.
  context.failReads({ kind: "outcome_unknown" });
  const commit = context.store.commitOperation.bind(context.store);
  context.store.commitOperation = async () => {
    context.store.commitOperation = commit;
    return { kind: "recovery_fenced" };
  };
  assert.deepEqual(await context.payments.executeOperation(prompt.operationId), prompt);
  context.failReads();
  assert.equal((await context.store.findRequest(scope, "buyer", "prompt"))?.state, "prepared");
  context.setClock("2026-01-16T12:29:00Z");
  await context.payments.repair(10);
  assert.equal(context.commands.length, 1);

  // A runtime that stops right after admission leaves the change unsent but prepared.
  const admit = context.store.admitOperation.bind(context.store);
  context.store.admitOperation = async (...args) => {
    const admitted = await admit(...args);
    context.payments.stop();
    return admitted;
  };
  const stopping = await context.change("stopping", "pro", "next_renewal");
  assert.equal(stopping.kind, "pending");
  assert.equal((await context.store.findRequest(scope, "buyer", "stopping"))?.state, "prepared");
  // The stopped runtime still replays the key, and only a new request is unavailable.
  assert.deepEqual(await context.change("stopping", "pro", "next_renewal"), stopping);
  assert.deepEqual(await context.change("after-stop", "pro", "next_renewal"), {
    kind: "rejected",
    code: "unavailable",
  });
});

void test("a change the provider declined stays recorded only until the next one is sent", async () => {
  const context = await subscribed("basic");
  context.respond(async () => ({ kind: "rejected", code: "payment_declined" }));
  assert.deepEqual(await context.change("declined", "pro", "prorated_now"), {
    kind: "rejected",
    code: "payment_declined",
  });
  const declined = (await context.binding())?.planChanges ?? [];
  assert.equal(declined.length, 1);
  assert.equal(declined[0]?.confirmedVersion, undefined);
  // The fresh read before the retry still shows basic, so the declined change never applied.
  context.respond(async (command) => context.apply(command));
  assert.equal((await context.change("retry", "pro", "prorated_now")).kind, "succeeded");
  const retried = (await context.binding())?.planChanges ?? [];
  assert.equal(retried.length, 1);
  assert.notEqual(retried[0]?.operationId, declined[0]?.operationId);
});

void test("a renewal billing a pending change completes before the subscription update confirms it", async () => {
  const context = await subscribed("basic");
  assert.equal((await context.change("later", "pro", "next_renewal")).kind, "succeeded");
  // The renewal webhook overtakes the subscription update that shows the new price.
  await observe(
    context,
    transaction("renewal-feb", "renewal-feb", [line("line-feb", "pro", nextPeriod)], {
      version: "2026-02-01T00:00:01Z",
    }),
  );
  const february = await context.purchased("renewal-feb");
  assert.equal(february?.completion?.offer.offerId, "pro");
  assert.deepEqual(february.flags, []);
  // The same change cannot bill a period that started before it was requested.
  await observe(
    context,
    transaction("renewal-jan", "renewal-jan", [line("line-jan", "pro", period)], {
      version: "2026-01-01T00:00:01Z",
    }),
  );
  const january = await context.purchased("renewal-jan");
  assert.ok(january);
  assert.equal(january.completion, undefined);
  assert.ok(january.flags.includes("catalog_mismatch"));

  context.remote.period = nextPeriod;
  context.remote.version = "2026-02-01T00:00:02Z";
  await observe(context, context.subscription("february"));
  const binding = await context.binding();
  assert.equal(binding?.planChanges?.[0]?.confirmedVersion, "2026-02-01T00:00:02Z");
  assert.equal(binding.offer.offerId, "pro");
});

void test("plan changes are limited per period and old history compacts without moving the plan", async () => {
  const context = await subscribed("basic");
  const months = ["01", "02", "03", "04", "05", "06"].map((month) => `2026-${month}-01T00:00:00Z`);
  let plan: Plan = "basic",
    sequence = 0;
  const toggle = (): Plan => (plan === "basic" ? "pro" : "basic");
  const changeNow = async () => {
    plan = toggle();
    sequence += 1;
    assert.equal(
      (await context.change(`change-${sequence}`, plan, "next_renewal")).kind,
      "succeeded",
    );
    await observe(context, context.subscription(`confirm-${sequence}`));
  };
  for (let index = 0; index < 4; index += 1) {
    const current = { startsAt: months[index] ?? "", endsAt: months[index + 1] ?? "" };
    context.remote.period = current;
    context.setClock(current.startsAt.replace("-01T", "-10T"));
    context.remote.version = current.startsAt.replace("-01T", "-10T");
    for (let turn = 0; turn < 3; turn += 1) {
      await changeNow();
    }
    if (index === 0) {
      assert.deepEqual(await context.change("fourth", toggle(), "next_renewal"), {
        kind: "rejected",
        code: "rate_limited",
        retryAt: current.endsAt,
      });
    }
  }
  const full = await context.binding();
  assert.equal(full?.planChanges?.length, 12);
  assert.equal(full.offer.offerId, "pro", "March's last change renews in April");

  const may = { startsAt: months[4] ?? "", endsAt: months[5] ?? "" };
  context.remote.period = may;
  context.setClock("2026-05-10T00:00:00Z");
  context.remote.version = "2026-05-10T00:00:00Z";
  await changeNow();
  const compacted = await context.binding();
  assert.equal(compacted?.planChanges?.length, 12);
  assert.equal(compacted.planChanges[0]?.operationId, full.planChanges[1]?.operationId);
  assert.equal(compacted.offer.offerId, "basic", "April's last change renews in May");
  assert.equal(compacted.planChanges.at(-1)?.targetOffer.offerId, plan);
  // The renewal of the current period still completes at the plan it billed.
  await observe(
    context,
    transaction("renewal-may", "renewal-may", [line("line-may", "basic", may)], {
      version: "2026-05-01T00:00:01Z",
    }),
  );
  assert.equal((await context.purchased("renewal-may"))?.completion?.offer.offerId, "basic");
});

void test("a plan-change charge is held unless its owner, lines, rate, period and amounts reconcile", async () => {
  const unmatched = await subscribed("basic");
  await observe(unmatched, upgrade("dashboard-change", "dashboard-change"));
  const dashboard = await unmatched.purchased("dashboard-change");
  assert.ok(dashboard);
  assert.equal(dashboard.completion, undefined, "a change this SDK did not dispatch is held");
  assert.ok(dashboard.flags.includes("unsupported"));

  const context = await subscribed("basic");
  assert.equal((await context.change("upgrade", "pro", "prorated_now")).kind, "succeeded");
  // Paddle may credit the old plan through an adjustment instead of a credit line.
  await observe(context, upgrade("charge-only", "charge-only", [upgradeCharge()]));
  const chargeOnly = (await context.purchased("charge-only"))?.completion;
  assert.equal(chargeOnly?.classification, "plan_change");
  assert.deepEqual(chargeOnly.total, money("USD", "1200"));
  assert.equal(chargeOnly.planChange?.credit, undefined);
  const later = { rate: "0.5", period: { ...remainder, endsAt: "2026-02-02T00:00:00Z" } };
  const cases: readonly (readonly [string, TransactionObservation, EvidenceFlag])[] = [
    [
      "split",
      upgrade("split", "split", [
        prorated("charge", "pro", 1, { subtotal: "1000", tax: "200", amount: "1100" }),
        upgradeCredit(),
      ]),
      "catalog_mismatch",
    ],
    [
      "sum",
      upgrade("sum", "sum", undefined, { total: yes(money("USD", "700")) }),
      "catalog_mismatch",
    ],
    [
      "rate",
      upgrade("rate", "rate", [
        upgradeCharge(),
        prorated(
          "credit",
          "basic",
          -1,
          { subtotal: "-500", tax: "-100" },
          {
            rate: "0.4",
            period: remainder,
          },
        ),
      ]),
      "catalog_mismatch",
    ],
    [
      "period",
      upgrade("period", "period", [
        prorated("charge", "pro", 1, { subtotal: "1000", tax: "200" }, later),
        prorated("credit", "basic", -1, { subtotal: "-500", tax: "-100" }, later),
      ]),
      "catalog_mismatch",
    ],
    [
      "two-charges",
      upgrade("two-charges", "two-charges", [
        upgradeCharge(),
        { ...upgradeCharge(), providerLineRef: "charge-2", providerPriceRef: "price-extra" },
        upgradeCredit(),
      ]),
      "catalog_mismatch",
    ],
    [
      "customer",
      upgrade("customer", "customer", undefined, { customerRef: yes("someone-else") }),
      "ownership_mismatch",
    ],
  ];
  for (const [ref, observation, reason] of cases) {
    await observe(context, observation);
    const held = await context.purchased(ref);
    assert.ok(held, ref);
    assert.equal(held.completion, undefined, ref);
    assert.ok(held.flags.includes(reason), `${ref}: ${held.flags.join(",")}`);
  }
});
