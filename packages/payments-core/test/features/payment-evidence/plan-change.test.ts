import assert from "node:assert/strict";
import test from "node:test";
import {
  canonicalJson,
  createPayments,
  digest,
  money,
  type BindingPlanChange,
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
const prices = { basic: "1000", team: "1000", pro: "2000", ultra: "3000" } as const;
type Plan = keyof typeof prices;
// The Host catalog order: team is a different plan at the same rank as basic.
const ranks: Record<Plan, number> = { basic: 1, team: 1, pro: 2, ultra: 3 };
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
    planRank: ranks[plan],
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

type Checkout = PaymentProvider["createCheckout"];
const initialCheckout: Checkout = async (command) => ({
  kind: "succeeded",
  value: { intentId: command.intentId, transactionRef: "initial", checkout: { token: "t" } },
});
function setup(operationTimeoutMs = 1000) {
  const store = new MemoryPaymentStore();
  let checkout = initialCheckout;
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
  let readFault: ProviderResult<VerifiedInput> | undefined,
    catalogFault: Error | undefined,
    catalogReads = 0;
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
    createCheckout: (...args) => checkout(...args),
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
  const offers: Record<string, OfferSnapshot> = Object.fromEntries(
    (Object.keys(prices) as Plan[]).map((plan) => [plan, offer(plan)]),
  );
  const payments = createPayments({
    scope,
    producerNamespace: "payments",
    provider,
    store,
    catalog: {
      resolveOffer: async (_scope, offerId) => {
        catalogReads += 1;
        if (catalogFault) {
          throw catalogFault;
        }
        return offers[offerId];
      },
    },
    now: () => clock,
    newId: () => `id-${++counter}`,
    operationTimeoutMs,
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
    failCatalog: (fault?: Error) => {
      catalogFault = fault;
    },
    catalogReads: () => catalogReads,
    replaceCheckout: (handler: Checkout) => {
      checkout = handler;
    },
  };
}
type Context = ReturnType<typeof setup>;
async function observe(context: Context, observation: Observation) {
  assert.equal((await context.payments.ingestVerifiedInput(input(observation))).kind, "succeeded");
  assert.equal(await context.payments.processInbox(observation.source.receiptId), "processed");
}
async function subscribed(plan: Plan, prepare?: (context: Context) => void) {
  const context = setup();
  prepare?.(context);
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
  return helpers(context, checkout.value.intentId);
}
/** A checkout whose outcome was lost and then retried leaves two paid provider transactions, and
 * so two subscription streams, behind one intent. */
async function twoStreams() {
  const context = setup(1);
  let intentId = "";
  const first: { resolve?: (result: Awaited<ReturnType<Checkout>>) => void } = {};
  context.replaceCheckout(async (command) => {
    intentId = command.intentId;
    return new Promise((resolve) => {
      first.resolve = resolve;
    });
  });
  const unknownResult = await context.payments.startPurchase({
    buyerId: "buyer",
    offerId: "basic",
    requestKey: "purchase",
  });
  assert.ok(unknownResult.kind === "outcome_unknown");
  const operation = await context.payments.inspectOperation(unknownResult.operationId);
  assert.ok(operation);
  await context.payments.resolveUnknownOperation({
    operationId: operation.operationId,
    expectedRevision: operation.revision,
    actorId: "operator",
    auditRef: "duplicate-risk",
    reason: "recover",
    action: "retry",
    acceptedDuplicateRisk: true,
  });
  context.replaceCheckout(async (command) => ({
    kind: "succeeded",
    value: { intentId: command.intentId, transactionRef: "initial-b", checkout: { token: "b" } },
  }));
  await context.payments.executeOperation(operation.operationId);
  assert.ok(first.resolve, "the lost checkout is still waiting");
  first.resolve({
    kind: "succeeded",
    value: { intentId, transactionRef: "initial", checkout: { token: "a" } },
  });
  await context.payments.drain();
  for (const [ref, stream] of [
    ["initial", "sub-a"],
    ["initial-b", "sub-b"],
  ] as const) {
    await observe(
      context,
      transaction(ref, ref, [line(`line-${ref}`, "basic", previous)], {
        origin: yes("api"),
        subscriptionRef: yes(stream),
        version: "2025-12-01T00:00:00Z",
      }),
    );
  }
  return helpers(context, intentId);
}
async function helpers(context: Context, intentId: string) {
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
type Subscribed = Awaited<ReturnType<typeof helpers>>;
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
  const conflict = { kind: "rejected", code: "conflict" };
  assert.deepEqual(await context.change("upgrade", "pro", "next_renewal"), conflict);
  assert.deepEqual(await context.change("upgrade", "ultra", "prorated_now"), conflict);
  const reuse = (bindingId: string, requestKey: string) =>
    context.payments.changePlan({
      buyerId: "buyer",
      bindingId,
      requestKey,
      offerId: "pro",
      billing: "prorated_now",
    });
  assert.deepEqual(await reuse("another-binding", "upgrade"), conflict);
  // A key that already names a purchase never turns into a plan change.
  assert.deepEqual(await reuse(context.bindingId, "purchase"), conflict);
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
  // A downgrade is never prorated now: Paddle would credit a period the buyer keeps using.
  assert.deepEqual(await context.change("downgrade-now", "basic", "prorated_now"), {
    kind: "rejected",
    code: "validation",
  });
  assert.equal(context.commands.length, 0);
  assert.deepEqual(await context.change("downgrade", "basic", "next_renewal"), {
    kind: "succeeded",
    value: { billing: "next_renewal", providerPriceRef: "price-basic" },
  });
  await observe(context, context.subscription("downgraded"));
  const downgraded = await context.binding();
  assert.equal(downgraded?.planChanges?.[0]?.confirmedVersion, context.remote.version);
  assert.equal(downgraded.offer.offerId, "pro", "the paid plan stays until the period ends");

  // Back to the paid pro is not an upgrade, and an upgrade past it would prorate from basic,
  // a price this period was not paid at.
  assert.deepEqual(await context.change("upgrade-back", "pro", "prorated_now"), {
    kind: "rejected",
    code: "validation",
  });
  assert.deepEqual(await context.change("upgrade-past", "ultra", "prorated_now"), {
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

void test("an upgrade is charged now and a switch at the renewal grants nothing before it is paid", async () => {
  const context = await subscribed("basic");
  // An upgrade waiting for the renewal would name a plan this period was not paid for.
  assert.deepEqual(await context.change("upgrade-later", "pro", "next_renewal"), {
    kind: "rejected",
    code: "validation",
  });
  // A plan at the same rank is a switch, not an upgrade: there is nothing to charge now.
  assert.deepEqual(await context.change("switch-now", "team", "prorated_now"), {
    kind: "rejected",
    code: "validation",
  });
  // Without the catalog order core cannot tell the direction.
  const unranked: Record<string, unknown> = { ...offer("ultra"), offerId: "unranked" };
  Reflect.deleteProperty(unranked, "planRank");
  context.offers["unranked"] = unranked as OfferSnapshot;
  assert.deepEqual(
    await context.payments.changePlan({
      buyerId: "buyer",
      bindingId: context.bindingId,
      requestKey: "unranked",
      offerId: "unranked",
      billing: "prorated_now",
    }),
    { kind: "rejected", code: "catalog_mismatch" },
  );
  assert.equal(context.commands.length, 0);

  assert.equal((await context.change("later", "team", "next_renewal")).kind, "succeeded");
  await observe(context, context.subscription("scheduled-switch"));
  const scheduled = await context.binding();
  assert.equal(scheduled?.planChanges?.[0]?.confirmedVersion, context.remote.version);
  assert.equal(scheduled.offer.offerId, "basic", "nothing was paid for team in this period");
  const observed = (await context.payments.readObservedSubscription("buyer", context.bindingId))
    ?.observations[0];
  assert.ok(observed);
  assert.ok(!observed.flags.includes("catalog_mismatch"));

  // No immediate charge was requested, so a subscription_update charge cannot complete it, even
  // one that bills exactly this change's target and credits its source.
  const charged = prorated("charge", "team", 1, { subtotal: "1000", tax: "200" });
  await observe(context, upgrade("unrequested", "unrequested", [charged, upgradeCredit()]));
  const unrequested = await context.purchased("unrequested");
  assert.ok(unrequested);
  assert.equal(unrequested.completion, undefined);
  assert.ok(unrequested.flags.includes("unsupported"));
  // Prorating now from a plan the period did not pay for would bill the wrong difference.
  assert.deepEqual(await context.change("ultra-now", "ultra", "prorated_now"), {
    kind: "rejected",
    code: "conflict",
  });
  assert.equal(context.commands.length, 1);

  // The renewal bills team in full, and only then is team the paid plan.
  await observe(
    context,
    transaction("renewal-feb", "renewal-feb", [line("line-feb", "team", nextPeriod)], {
      version: "2026-02-01T00:00:01Z",
    }),
  );
  assert.equal((await context.purchased("renewal-feb"))?.completion?.offer.offerId, "team");
  await observe(context, {
    ...context.subscription("february"),
    version: "2026-02-01T00:00:02Z",
    currentPeriod: yes(nextPeriod),
  });
  assert.equal((await context.binding())?.offer.offerId, "team");
});

void test("the paid plan takes its rank from the current catalog, then from its snapshot", async () => {
  // A subscription bought before plans had a rank keeps a snapshot without one.
  const context = await subscribed("basic", (fresh) => {
    const legacy: Record<string, unknown> = { ...offer("basic") };
    Reflect.deleteProperty(legacy, "planRank");
    fresh.offers["basic"] = legacy as OfferSnapshot;
  });
  assert.equal((await context.binding())?.offer.planRank, undefined);
  const mismatch = { kind: "rejected", code: "catalog_mismatch" };
  assert.deepEqual(await context.change("unranked", "pro", "prorated_now"), mismatch);
  context.offers["basic"] = { ...offer("basic"), planRank: 1.5 };
  assert.deepEqual(await context.change("invalid-rank", "pro", "prorated_now"), mismatch);
  context.offers["basic"] = { ...offer("basic"), planRank: -1 };
  assert.deepEqual(await context.change("negative-rank", "pro", "prorated_now"), mismatch);
  context.offers["basic"] = { ...offer("basic"), planRank: 2 };
  assert.deepEqual(await context.change("same-rank", "pro", "prorated_now"), {
    kind: "rejected",
    code: "validation",
  });
  assert.equal(context.commands.length, 0);
  context.offers["basic"] = offer("basic");
  assert.equal((await context.change("ranked", "pro", "prorated_now")).kind, "succeeded");

  // The catalog's rank wins over the one the snapshot was bought with, and a catalog entry
  // without a rank is not filled in from the snapshot.
  const reranked = await subscribed("basic");
  reranked.offers["basic"] = { ...offer("basic"), planRank: 3 };
  assert.deepEqual(await reranked.change("reranked", "pro", "prorated_now"), {
    kind: "rejected",
    code: "validation",
  });
  const unrankedEntry: Record<string, unknown> = { ...offer("basic") };
  Reflect.deleteProperty(unrankedEntry, "planRank");
  reranked.offers["basic"] = unrankedEntry as OfferSnapshot;
  assert.deepEqual(await reranked.change("unranked-entry", "pro", "prorated_now"), mismatch);
  assert.equal(reranked.commands.length, 0);

  // A plan the catalog no longer offers keeps the rank its snapshot was bought with.
  const retired = await subscribed("basic");
  Reflect.deleteProperty(retired.offers, "basic");
  assert.equal((await retired.change("retired", "pro", "prorated_now")).kind, "succeeded");
});

void test("the direction is judged against the plan paid now, at admission and at dispatch", async () => {
  // Paddle already renewed into a confirmed downgrade, but the renewal webhook is not here yet.
  const context = await subscribed("ultra");
  assert.equal((await context.change("downgrade", "basic", "next_renewal")).kind, "succeeded");
  await observe(context, context.subscription("downgraded"));
  context.setClock("2026-02-01T00:40:00Z");
  context.remote.period = nextPeriod;
  context.remote.version = "2026-02-01T00:00:05Z";
  assert.equal((await context.binding())?.offer.offerId, "ultra");
  // pro ranks above the basic plan paid for now, so it is an upgrade and is charged now.
  assert.deepEqual(await context.change("stale-downgrade", "pro", "next_renewal"), {
    kind: "rejected",
    code: "validation",
  });
  assert.equal(context.commands.length, 1);
  assert.equal((await context.change("upgrade", "pro", "prorated_now")).kind, "succeeded");
  assert.equal(context.commands.length, 2);

  // A catalog that reorders plans between admission and dispatch is caught at dispatch.
  const reordered = await subscribed("pro");
  const admit = reordered.store.admitOperation.bind(reordered.store);
  reordered.store.admitOperation = async (...args) => {
    const admitted = await admit(...args);
    reordered.offers["basic"] = { ...offer("basic"), planRank: 5 };
    return admitted;
  };
  assert.deepEqual(await reordered.change("downgrade", "basic", "next_renewal"), {
    kind: "rejected",
    code: "conflict",
  });
  assert.equal(reordered.commands.length, 0);
  assert.equal((await reordered.store.findRequest(scope, "buyer", "downgrade"))?.state, "rejected");
});

/** Runs `between` once, right after the next operation is admitted and before it is dispatched. */
function afterAdmission(context: Subscribed, between: () => Promise<void>) {
  const admit = context.store.admitOperation.bind(context.store);
  context.store.admitOperation = async (...args) => {
    const admitted = await admit(...args);
    context.store.admitOperation = admit;
    await between();
    return admitted;
  };
}

void test("what moves between admission and dispatch is checked again before anything is sent", async () => {
  const conflict = { kind: "rejected", code: "conflict" };

  // The period ends between admission and dispatch, and with it the paid plan becomes the
  // confirmed downgrade, so pro is now above it.
  const renewed = await subscribed("ultra");
  assert.equal((await renewed.change("downgrade", "basic", "next_renewal")).kind, "succeeded");
  await observe(renewed, renewed.subscription("downgraded"));
  renewed.setClock("2026-01-31T23:55:00Z");
  afterAdmission(renewed, async () => {
    renewed.setClock("2026-02-01T00:05:00Z");
    renewed.remote.period = nextPeriod;
    renewed.remote.version = "2026-02-01T00:00:05Z";
  });
  assert.deepEqual(await renewed.change("pro-later", "pro", "next_renewal"), conflict);
  assert.equal(renewed.commands.length, 1);

  // The runtime clock is behind the provider, which already shows the next period: the plan
  // paid for is judged from that period's start, not from the runtime's now.
  const skewed = await subscribed("ultra");
  assert.equal((await skewed.change("downgrade", "basic", "next_renewal")).kind, "succeeded");
  await observe(skewed, skewed.subscription("downgraded"));
  skewed.setClock("2026-01-31T23:50:00Z");
  skewed.remote.period = nextPeriod;
  skewed.remote.version = "2026-02-01T00:00:05Z";
  assert.deepEqual(await skewed.change("pro-later", "pro", "next_renewal"), conflict);
  assert.equal(skewed.commands.length, 1);

  // A pending downgrade is confirmed between admission and dispatch, and the provider is back
  // at the old price: the change was built from a plan the provider no longer holds for it.
  const moved = await subscribed("pro");
  assert.equal((await moved.change("downgrade", "basic", "next_renewal")).kind, "succeeded");
  afterAdmission(moved, async () => {
    await observe(moved, moved.subscription("downgraded"));
    moved.remote.price = "price-pro";
    moved.remote.version = "2026-01-16T12:00:00.500000Z";
  });
  assert.deepEqual(await moved.change("team-later", "team", "next_renewal"), conflict);
  assert.equal(moved.commands.length, 1);
});

void test("dispatch reads the catalog only inside the window and stores a refusal when it cannot", async () => {
  const context = await subscribed("basic");
  // A lost dispatch race leaves the change prepared until after its window.
  const begin = context.store.beginExternalDispatch.bind(context.store);
  context.store.beginExternalDispatch = async () => {
    context.store.beginExternalDispatch = begin;
    return { kind: "conflict" };
  };
  assert.equal((await context.change("late", "pro", "prorated_now")).kind, "pending");
  context.setClock("2026-01-16T12:15:01Z");
  context.failCatalog(new Error("catalog down"));
  const reads = context.catalogReads();
  await context.payments.repair(10);
  assert.equal(context.catalogReads(), reads, "the window refuses it before the catalog");
  assert.equal((await context.store.findRequest(scope, "buyer", "late"))?.state, "rejected");

  // Inside the window a catalog that throws is a stored refusal, so repair has nothing to send.
  context.failCatalog();
  afterAdmission(context, async () => {
    context.failCatalog(new Error("catalog down"));
  });
  assert.deepEqual(await context.change("catalog-down", "pro", "prorated_now"), {
    kind: "rejected",
    code: "unavailable",
  });
  context.failCatalog();
  assert.equal(
    (await context.store.findRequest(scope, "buyer", "catalog-down"))?.state,
    "rejected",
  );
  assert.equal((await context.payments.repair(10)).prepared, 0);
  assert.equal(context.commands.length, 0);
});

void test("a repriced plan is another plan at the provider until a renewal pays for it", async () => {
  const context = await subscribed("pro");
  assert.equal((await context.change("downgrade", "basic", "next_renewal")).kind, "succeeded");
  await observe(context, context.subscription("downgraded"));
  // The catalog moves pro to a new price, so canceling the downgrade moves to that price.
  context.offers["pro"] = {
    ...offer("pro"),
    version: "v2",
    lines: [{ providerPriceRef: "price-pro-v2", benefitSlotId: "benefit-pro", quantity: 1 }],
  };
  assert.equal((await context.change("cancel", "pro", "next_renewal")).kind, "succeeded");
  assert.equal(context.commands.at(-1)?.targetOffer.lines[0]?.providerPriceRef, "price-pro-v2");
  await observe(context, context.subscription("repriced"));
  // This period was paid at the old pro price; prorating from the new one would bill the wrong
  // difference, so an upgrade waits for the renewal.
  assert.deepEqual(await context.change("upgrade", "ultra", "prorated_now"), {
    kind: "rejected",
    code: "conflict",
  });
  assert.equal(context.commands.length, 2);
});

void test("an upgrade right after canceling a downgrade starts from the same plan, however snapshotted", async () => {
  const unranked = (fresh: Context) => {
    const legacy: Record<string, unknown> = { ...offer("pro") };
    Reflect.deleteProperty(legacy, "planRank");
    fresh.offers["pro"] = legacy as OfferSnapshot;
  };
  // The same snapshot, a newer catalog version, and a snapshot bought before plans had a rank.
  const variants = [
    { name: "stable", prepare: undefined, catalog: offer("pro") },
    { name: "new-version", prepare: undefined, catalog: { ...offer("pro"), version: "v2" } },
    { name: "unranked", prepare: unranked, catalog: offer("pro") },
  ];
  for (const { name, prepare, catalog } of variants) {
    const context = await subscribed("pro", prepare);
    context.offers["pro"] = catalog;
    assert.equal((await context.change("downgrade", "basic", "next_renewal")).kind, "succeeded");
    await observe(context, context.subscription("downgraded"));
    assert.equal((await context.change("cancel", "pro", "next_renewal")).kind, "succeeded");
    await observe(context, context.subscription("canceled"));
    const upgraded = await context.change("upgrade", "ultra", "prorated_now");
    assert.equal(upgraded.kind, "succeeded", name);
    assert.equal(context.commands.length, 3, name);
  }
});

void test("a change on one subscription stream is never confirmed or billed through another", async () => {
  const context = await twoStreams();
  const streams = await context.binding();
  assert.deepEqual(streams?.providerSubscriptionRefs, ["sub-a", "sub-b"]);
  assert.equal(streams.selectedSubscriptionRef, "sub-a");
  assert.equal((await context.change("upgrade", "pro", "prorated_now")).kind, "succeeded");
  assert.equal(context.commands[0]?.subscriptionRef, "sub-a");

  // sub-b shows pro too, but the change was made on sub-a.
  await observe(context, { ...context.subscription("b-updated"), subscriptionRef: "sub-b" });
  const unconfirmed = await context.binding();
  assert.ok(unconfirmed);
  assert.equal(unconfirmed.planChanges?.[0]?.confirmedVersion, undefined);
  assert.equal(unconfirmed.offer.offerId, "basic");
  const billedElsewhere: readonly TransactionObservation[] = [
    upgrade("b-charge", "b-charge", undefined, { subscriptionRef: yes("sub-b") }),
    transaction("b-renewal", "b-renewal", [line("line-b-feb", "pro", nextPeriod)], {
      subscriptionRef: yes("sub-b"),
      version: "2026-02-01T00:00:01Z",
    }),
  ];
  for (const observation of billedElsewhere) {
    await observe(context, observation);
    const held = await context.purchased(observation.transactionRef);
    assert.ok(held, observation.transactionRef);
    assert.equal(held.completion, undefined, observation.transactionRef);
  }

  // The stream the change was made on confirms it and completes its charge.
  await observe(context, context.subscription("a-updated"));
  assert.equal((await context.binding())?.offer.offerId, "pro");
  await observe(context, upgrade("a-charge", "a-charge"));
  assert.equal((await context.purchased("a-charge"))?.completion?.classification, "plan_change");
});

/** Every dispatch records the held plan as its source. These cases load a stored history that
 * broke that rule, which the reducer must not trust. */
function corruptLastChange(
  context: Subscribed,
  patch: (change: BindingPlanChange) => BindingPlanChange,
) {
  const load = context.store.loadReductionInput.bind(context.store);
  context.store.loadReductionInput = async (...args) => {
    const loaded = await load(...args);
    const changes = loaded?.state.subscriptionBindings[context.bindingId]?.planChanges;
    const last = changes?.at(-1);
    if (changes && last) {
      changes[changes.length - 1] = patch(last);
    }
    return loaded;
  };
}

void test("a stored change that does not start from the held plan neither confirms nor bills", async () => {
  const context = await subscribed("basic");
  assert.equal((await context.change("switch", "team", "next_renewal")).kind, "succeeded");
  await observe(context, context.subscription("switched"));
  assert.equal((await context.change("back", "basic", "next_renewal")).kind, "succeeded");
  corruptLastChange(context, (change) => ({ ...change, sourceOffer: offer("pro") }));
  await observe(context, context.subscription("switched-back"));
  const changes = (await context.binding())?.planChanges;
  assert.equal(changes?.length, 2);
  assert.equal(changes.at(-1)?.confirmedVersion, undefined);
  // The renewal bills the reverted plan, which only the untrusted change would explain.
  await observe(
    context,
    transaction("renewal-feb", "renewal-feb", [line("line-feb", "basic", nextPeriod)], {
      version: "2026-02-01T00:00:01Z",
    }),
  );
  const february = await context.purchased("renewal-feb");
  assert.ok(february);
  assert.equal(february.completion, undefined);

  // A source in another currency cannot prove the charge either, even without a credit line.
  const upgraded = await subscribed("basic");
  assert.equal((await upgraded.change("upgrade", "pro", "prorated_now")).kind, "succeeded");
  corruptLastChange(upgraded, (change) => ({
    ...change,
    sourceOffer: { ...change.sourceOffer, currency: "EUR" },
  }));
  await observe(upgraded, upgrade("charge-only", "charge-only", [upgradeCharge()]));
  const chargeOnly = await upgraded.purchased("charge-only");
  assert.ok(chargeOnly);
  assert.equal(chargeOnly.completion, undefined);
  assert.ok(chargeOnly.flags.includes("catalog_mismatch"));
});

void test("changing back to the paid plan at the renewal cancels a pending downgrade", async () => {
  const context = await subscribed("pro");
  assert.equal((await context.change("downgrade", "basic", "next_renewal")).kind, "succeeded");
  await observe(context, context.subscription("downgraded"));
  assert.equal((await context.change("cancel", "pro", "next_renewal")).kind, "succeeded");
  await observe(context, context.subscription("canceled"));
  const binding = await context.binding();
  assert.equal(binding?.offer.offerId, "pro");
  assert.equal(binding.planChanges?.at(-1)?.confirmedVersion, context.remote.version);
  await observe(
    context,
    transaction("renewal-feb", "renewal-feb", [line("line-feb", "pro", nextPeriod)], {
      version: "2026-02-01T00:00:01Z",
    }),
  );
  assert.equal((await context.purchased("renewal-feb"))?.completion?.offer.offerId, "pro");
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
  const stopping = await context.change("stopping", "pro", "prorated_now");
  assert.equal(stopping.kind, "pending");
  assert.equal((await context.store.findRequest(scope, "buyer", "stopping"))?.state, "prepared");
  // The stopped runtime still replays the key, and only a new request is unavailable.
  assert.deepEqual(await context.change("stopping", "pro", "prorated_now"), stopping);
  assert.deepEqual(await context.change("after-stop", "pro", "prorated_now"), {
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
  const context = await subscribed("pro");
  assert.equal((await context.change("later", "basic", "next_renewal")).kind, "succeeded");
  // The renewal webhook overtakes the subscription update that shows the new price.
  await observe(
    context,
    transaction("renewal-feb", "renewal-feb", [line("line-feb", "basic", nextPeriod)], {
      version: "2026-02-01T00:00:01Z",
    }),
  );
  const february = await context.purchased("renewal-feb");
  assert.equal(february?.completion?.offer.offerId, "basic");
  assert.deepEqual(february.flags, []);
  // The same change cannot bill a period that started before it was requested.
  await observe(
    context,
    transaction("renewal-jan", "renewal-jan", [line("line-jan", "basic", period)], {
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
  assert.equal(binding.offer.offerId, "basic");
});

void test("plan changes are limited per period and old history compacts without moving the plan", async () => {
  const context = await subscribed("basic");
  const months = ["01", "02", "03", "04", "05", "06"].map((month) => `2026-${month}-01T00:00:00Z`);
  // Switches at the same rank wait for the renewal, so every month can toggle both ways.
  let plan: Plan = "basic",
    sequence = 0;
  const toggle = (): Plan => (plan === "basic" ? "team" : "basic");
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
  assert.equal(full.offer.offerId, "team", "March's last change renews in April");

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
  const cases: (readonly [string, TransactionObservation, EvidenceFlag])[] = [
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
      "customer",
      upgrade("customer", "customer", undefined, { customerRef: yes("someone-else") }),
      "ownership_mismatch",
    ],
  ];
  // Each case breaks exactly one structural rule of an otherwise valid charge, so dropping any
  // single check lets that case complete.
  const early = { rate: "0.5", period: { ...remainder, startsAt: "2025-12-31T00:00:00Z" } };
  const odd = { rate: "1.5", period: remainder };
  const charge = upgradeCharge(),
    credit = upgradeCredit();
  const structural: readonly (readonly [string, readonly ProviderLine[], EvidenceFlag])[] = [
    ["quantity", [{ ...charge, quantity: 2 }, credit], "catalog_mismatch"],
    ["trial", [{ ...charge, trial: yes(true) }, credit], "catalog_mismatch"],
    ["not-prorated", [{ ...charge, proration: yes(false) }, credit], "catalog_mismatch"],
    ["credit-not-prorated", [charge, { ...credit, proration: yes(false) }], "catalog_mismatch"],
    [
      "yearly",
      [{ ...charge, billingCycle: yes({ interval: "year", frequency: 1 }) }, credit],
      "catalog_mismatch",
    ],
    [
      "bimonthly",
      [{ ...charge, billingCycle: yes({ interval: "month", frequency: 2 }) }, credit],
      "catalog_mismatch",
    ],
    [
      "rate-format",
      [
        prorated("charge", "pro", 1, { subtotal: "1000", tax: "200" }, odd),
        prorated("credit", "basic", -1, { subtotal: "-500", tax: "-100" }, odd),
      ],
      "catalog_mismatch",
    ],
    [
      "credit-end",
      [charge, prorated("credit", "basic", -1, { subtotal: "-500", tax: "-100" }, later)],
      "catalog_mismatch",
    ],
    ["credit-quantity", [charge, { ...credit, quantity: -2 }], "catalog_mismatch"],
    [
      "credit-split",
      [charge, prorated("credit", "basic", -1, { subtotal: "-500", tax: "-100", amount: "-700" })],
      "catalog_mismatch",
    ],
    [
      "negative-tax",
      [prorated("charge", "pro", 1, { subtotal: "1010", tax: "-10" }), credit],
      "catalog_mismatch",
    ],
    ["line-currency", [{ ...charge, amount: money("EUR", "1200") }, credit], "catalog_mismatch"],
    [
      "early-start",
      [
        prorated("charge", "pro", 1, { subtotal: "1000", tax: "200" }, early),
        prorated("credit", "basic", -1, { subtotal: "-500", tax: "-100" }, early),
      ],
      "catalog_mismatch",
    ],
    ["zero-total", [prorated("charge", "pro", 1, { subtotal: "0", tax: "0" })], "catalog_mismatch"],
    ["unknown-trial", [{ ...charge, trial: unknown }, credit], "incomplete"],
  ];
  for (const [ref, lines, reason] of structural) {
    cases.push([ref, upgrade(ref, ref, lines), reason]);
  }
  // An extra line beside a valid charge and credit, with the total of those two only.
  const extra: readonly (readonly [string, ProviderLine])[] = [
    ["two-charges", { ...charge, providerLineRef: "charge-2", providerPriceRef: "price-extra" }],
    ["two-credits", { ...credit, providerLineRef: "credit-2" }],
    ["zero-line", { ...line("zero", "basic", remainder), quantity: 0, amount: money("USD", "0") }],
  ];
  for (const [ref, item] of extra) {
    cases.push([
      ref,
      upgrade(ref, ref, [charge, credit, item], { total: yes(money("USD", "600")) }),
      "catalog_mismatch",
    ]);
  }
  // Prices other than the dispatched change's target and source are a change made elsewhere.
  const ultra = prorated("charge", "ultra", 1, { subtotal: "1000", tax: "200" });
  const team = prorated("credit", "team", -1, { subtotal: "-500", tax: "-100" });
  cases.push(
    ["other-target", upgrade("other-target", "other-target", [ultra, credit]), "unsupported"],
    ["other-source", upgrade("other-source", "other-source", [charge, team]), "unsupported"],
    [
      "no-stream",
      upgrade("no-stream", "no-stream", undefined, { subscriptionRef: yes(null) }),
      "incomplete",
    ],
  );
  // A pending version ties the transaction to this binding before its completed version, which
  // lost the stream, arrives.
  await observe(
    context,
    upgrade("no-stream", "no-stream-pending", undefined, {
      status: "pending",
      statusMeaning: { kind: "not_completed" },
      version: "2026-01-16T12:00:00Z",
    }),
  );
  cases.push(
    [
      "currency",
      upgrade("currency", "currency", undefined, { currency: yes("EUR") }),
      "catalog_mismatch",
    ],
    [
      "total-currency",
      upgrade("total-currency", "total-currency", undefined, { total: yes(money("EUR", "600")) }),
      "catalog_mismatch",
    ],
    [
      "intent",
      upgrade("intent", "intent", undefined, { intentCorrelation: yes("another-intent") }),
      "ownership_mismatch",
    ],
    [
      "no-customer",
      upgrade("no-customer", "no-customer", undefined, { customerRef: yes(null) }),
      "incomplete",
    ],
  );
  for (const [ref, observation, reason] of cases) {
    await observe(context, observation);
    const held = await context.purchased(ref);
    assert.ok(held, ref);
    assert.equal(held.completion, undefined, ref);
    assert.ok(held.flags.includes(reason), `${ref}: ${held.flags.join(",")}`);
  }
});

void test("a pair of full-price units completes only for the whole bound period", async () => {
  const context = await subscribed("basic");
  context.setClock("2026-01-01T00:00:10Z");
  const loadOperation = context.store.loadOperation.bind(context.store);
  context.store.loadOperation = async (...args) => {
    const loaded = await loadOperation(...args);
    if (loaded?.operation.kind === "plan_change" && loaded.operation.state === "prepared") {
      context.setClock("2026-01-01T00:00:20Z");
    }
    return loaded;
  };
  assert.equal((await context.change("upgrade", "pro", "prorated_now")).kind, "succeeded");
  context.store.loadOperation = loadOperation;
  function fullUnit(plan: "pro" | "basic", quantity: 1 | -1): ProviderLine {
    const unit = money("USD", (BigInt(prices[plan]) * BigInt(quantity)).toString());
    return {
      ...line(plan, plan, period),
      quantity,
      amount: unit,
      fullPeriodUnitCreatedAt: "2026-01-01T00:00:30Z",
      breakdown: { subtotal: unit, discount: money("USD", "0"), tax: money("USD", "0") },
    };
  }
  const charge = fullUnit("pro", 1),
    credit = fullUnit("basic", -1);
  const first = (await context.binding())?.planChanges?.[0];
  assert.ok(first);
  assert.equal(first.requestedAt, "2026-01-01T00:00:10Z");
  assert.equal(first.dispatchedAt, "2026-01-01T00:00:20Z");
  await observe(context, context.subscription("jan-updated"));
  context.setClock("2026-01-15T00:00:00Z");
  assert.equal((await context.change("feb-basic", "basic", "next_renewal")).kind, "succeeded");
  await observe(context, context.subscription("jan-down"));
  context.remote.period = nextPeriod;
  context.remote.version = "2026-02-01T00:00:01Z";
  context.setClock("2026-02-01T00:00:10Z");
  assert.equal((await context.change("feb-upgrade", "pro", "prorated_now")).kind, "succeeded");
  const beforeDispatch = [charge, credit].map((unit) => ({
    ...unit,
    fullPeriodUnitCreatedAt: "2026-01-01T00:00:15Z",
  }));
  await observe(context, upgrade("prior", "prior", beforeDispatch));
  assert.equal((await context.purchased("prior"))?.completion, undefined);
  await observe(context, upgrade("whole", "whole", [charge, credit]));
  const completion = (await context.purchased("whole"))?.completion;
  assert.equal(completion?.classification, "plan_change");
  assert.equal(completion.planChange?.rate, "1");
  assert.equal(completion.planChange.operationId, first.operationId);
  assert.deepEqual(completion.lines[0]?.period, period);
  for (const [id, lines] of [
    ["no-credit", [charge]],
    ["partial-period", [charge, { ...credit, period: yes(remainder) }]],
    ["mixed", [charge, upgradeCredit()]],
  ] as const) {
    await observe(context, upgrade(id, id, lines));
    assert.equal((await context.purchased(id))?.completion, undefined);
  }
  // An overlapping retained dispatch for the same pair cannot own the charge unambiguously.
  corruptLastChange(context, (later) => ({ ...first, operationId: later.operationId }));
  await observe(context, upgrade("ambiguous", "ambiguous", [charge, credit]));
  assert.equal((await context.purchased("ambiguous"))?.completion, undefined);
});
