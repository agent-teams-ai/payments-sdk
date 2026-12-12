import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { createPayments, type OfferSnapshot, type PaymentScope } from "@agent-teams/payments-core";
import { MemoryPaymentStore } from "@agent-teams/payments-core/testing";
import {
  createNowPaymentsProductionProvider,
  createNowPaymentsProvider,
  createNowPaymentsSandboxProvider,
  type NowPaymentsProductionOptions,
} from "../../../src/index.ts";

// Synthetic production credentials. The production factory has no transport option and captures
// the global fetch when it is built, so each test replaces the test process's fetch while it
// builds a provider. Outside that, the whole file runs with a fetch that fails any request, so a
// provider that read fetch later could still never reach a real NOWPayments origin.
const apiKey = "production-api-key-not-for-logs";
const ipnSecret = "production-ipn-secret-not-for-logs";
const sandboxIpnSecret = "sandbox-ipn-secret-of-another-account";
const productionScope: NowPaymentsProductionOptions["scope"] = {
  applicationId: "independent",
  paymentAccountId: "merchant-live",
  provider: "nowpayments",
  environment: "production",
};
const unexpected: typeof fetch = async () => assert.fail("Unexpected network call");
globalThis.fetch = unexpected;
const production: NowPaymentsProductionOptions = {
  scope: productionScope,
  apiKey,
  ipnCallbackUrl: "https://payments.example.test/webhooks/nowpayments",
  webhook: { endpointId: "production-endpoint", secret: ipnSecret },
};

/** withFetch builds a production provider while the test process's fetch is `transport`. */
function withFetch(
  transport: typeof fetch,
  options: NowPaymentsProductionOptions = production,
): ReturnType<typeof createNowPaymentsProductionProvider> {
  const original = globalThis.fetch;
  globalThis.fetch = transport;
  try {
    return createNowPaymentsProductionProvider(options);
  } finally {
    globalThis.fetch = original;
  }
}
const offer: OfferSnapshot = {
  applicationId: productionScope.applicationId,
  offerId: "fixed",
  version: "1",
  policyVersion: "production-policy",
  profile: "one_time",
  currency: "USD",
  allowZeroTotal: false,
  lines: [],
  fixedQuote: {
    quoteId: "quote-1",
    benefitSlotId: "allowance",
    amount: { currency: "USD", minorUnits: "1050" },
  },
};
// A fixed-rate USDT-TRC20 payment in the documented IPN shape, which names no incoming transaction.
// The authenticated GET below adds the `payin_hash` it reports.
const waiting = {
  payment_id: 5077125051,
  payment_status: "waiting",
  pay_address: "TProductionDepositAddress1",
  price_amount: 10.5,
  price_currency: "usd",
  pay_amount: 13.031147,
  actually_paid: 0,
  pay_currency: "usdttrc20",
  updated_at: "2026-12-12T10:00:00.000Z",
};
const tolerated = "nowpayments-direct-quoted-underpaid-tolerated-v1";

const at = (minute: number) => `2026-12-12T10:${String(minute).padStart(2, "0")}:00.000Z`;

/** sorted orders object keys recursively, as the provider does before signing. */
function sorted(value: unknown): unknown {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(
        Object.keys(value)
          .toSorted()
          .map((key) => [key, sorted((value as Record<string, unknown>)[key])]),
      )
    : value;
}

/** sign reproduces the documented IPN signature: HMAC-SHA512 over JSON with recursively sorted keys. */
function sign(body: string, secret: string): string {
  return createHmac("sha512", secret)
    .update(JSON.stringify(sorted(JSON.parse(body))))
    .digest("hex");
}

/** openProduction starts one production purchase. Each `settle` answers the next authenticated
 * read with the given changes and returns the purchase's transaction. */
async function openProduction(underpaymentToleranceBps?: number) {
  const origins = new Set<string>();
  const posts: Record<string, unknown>[] = [];
  let read: Record<string, unknown> = {};
  let orderId = "";
  const transport: typeof fetch = async (url, options) => {
    assert.ok(options);
    const target = new URL(typeof url === "string" ? url : url instanceof URL ? url.href : url.url);
    origins.add(target.origin);
    assert.equal(new Headers(options.headers).get("x-api-key"), apiKey);
    assert.equal(options.redirect, "error");
    // The key travels only in its header, never in the URL or a request body.
    assert.equal(target.href.includes(apiKey), false);
    assert.equal(typeof options.body === "string" && options.body.includes(apiKey), false);
    if (options.method === "POST") {
      assert.equal(target.pathname, "/v1/payment");
      assert.ok(typeof options.body === "string");
      const body = JSON.parse(options.body) as Record<string, unknown>;
      posts.push(body);
      orderId = String(body["order_id"]);
      const created = { ...waiting, payment_id: "5077125051", order_id: orderId };
      return new Response(JSON.stringify(created), { status: 201 });
    }
    assert.equal(options.method, "GET");
    assert.equal(target.pathname, "/v1/payment/5077125051");
    return new Response(
      JSON.stringify({ ...waiting, payin_hash: null, order_id: orderId, ...read }),
    );
  };
  const provider = withFetch(transport, {
    ...production,
    ...(underpaymentToleranceBps === undefined ? {} : { underpaymentToleranceBps }),
  });
  const payments = createPayments({
    scope: productionScope,
    producerNamespace: "production-provider",
    provider,
    store: new MemoryPaymentStore(),
    catalog: { resolveOffer: async () => offer },
  });
  const close = async () => {
    payments.stop();
    await payments.drain();
  };
  try {
    const checkout = await payments.startPurchase({
      buyerId: "buyer",
      offerId: "fixed",
      requestKey: "production",
    });
    assert.equal(checkout.kind, "succeeded");
    const { intentId } = checkout.value;
    return {
      origins,
      posts,
      close,
      async settle(changes: Record<string, unknown>) {
        read = changes;
        assert.equal((await payments.refreshPurchase("buyer", intentId)).kind, "succeeded");
        await payments.repair();
        const purchase = await payments.readPurchase("buyer", intentId);
        assert.ok(purchase);
        assert.equal(purchase.transactions.length, 1);
        const transaction = purchase.transactions[0];
        assert.ok(transaction);
        return transaction;
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}

void test("the production factory reaches only the production API and refuses every sandbox setting", async () => {
  const run = await openProduction();
  try {
    const transaction = await run.settle({
      payment_status: "finished",
      actually_paid: 13.031147,
      updated_at: at(1),
    });
    assert.equal(transaction.completion?.total.minorUnits, "1050");
    assert.equal(transaction.completion.source.kind, "authenticated_api");
    assert.equal(transaction.completion.source.decoderVersion, "nowpayments-direct-v1");
    assert.equal(JSON.stringify(transaction).includes(apiKey), false);
    assert.deepEqual([...run.origins], ["https://api.nowpayments.io"]);
    assert.equal(run.posts.length, 1);
    const body = run.posts[0];
    assert.ok(body);
    assert.equal(body["is_fixed_rate"], true);
    assert.equal(body["is_fee_paid_by_user"], true);
    assert.equal(body["ipn_callback_url"], production.ipnCallbackUrl);
    assert.equal("case" in body, false);
  } finally {
    await run.close();
  }

  const sandboxScope: PaymentScope = { ...productionScope, environment: "sandbox" };
  const refusals: readonly (() => unknown)[] = [
    // The scope type only admits production; an untyped caller is refused at runtime.
    () =>
      createNowPaymentsProductionProvider({
        ...production,
        scope: sandboxScope,
      } as unknown as NowPaymentsProductionOptions),
    () =>
      createNowPaymentsProductionProvider({
        ...production,
        scope: { ...productionScope, provider: "paddle" },
      }),
    // The options type has no room for the simulation or a transport that could carry the key
    // elsewhere; an untyped caller is refused at runtime.
    ...[{ simulatedSandboxCollection: true }, { simulatedSandboxCollection: false }].map(
      (extra) => () =>
        createNowPaymentsProductionProvider({
          ...production,
          ...extra,
        } as unknown as NowPaymentsProductionOptions),
    ),
    () =>
      createNowPaymentsProductionProvider({
        ...production,
        transport: unexpected,
      } as unknown as NowPaymentsProductionOptions),
    () => createNowPaymentsSandboxProvider({ ...production, transport: unexpected }),
    () =>
      createNowPaymentsProvider({
        scope: productionScope,
        apiKey: "synthetic-provider",
        transport: unexpected,
        webhook: production.webhook,
      }),
  ];
  for (const refuse of refusals) {
    assert.throws(refuse, (error: unknown) => {
      assert.ok(error instanceof TypeError);
      for (const secret of [apiKey, ipnSecret]) {
        assert.equal(error.message.includes(secret), false);
      }
      return true;
    });
  }
  // The provider exposes only its scope, capabilities and operations, never its options.
  const provider = withFetch(unexpected);
  assert.deepEqual(Object.keys(provider).toSorted(), [
    "capabilities",
    "createCheckout",
    "readTransaction",
    "readTransactionInput",
    "scope",
    "verifyWebhook",
  ]);
  const shown = JSON.stringify(provider);
  for (const secret of [apiKey, ipnSecret]) {
    assert.equal(shown.includes(secret), false);
  }
});

void test("a production IPN verifies only under the production secret and the exact signed body", () => {
  const provider = withFetch(unexpected);
  const body = JSON.stringify({
    ...waiting,
    order_id: "intent-1",
    payment_status: "finished",
    actually_paid: 13.031147,
    actually_paid_at_fiat: 0,
    fee: { currency: "usdttrc20", depositFee: 0.1, serviceFee: 0.06, withdrawalFee: 0 },
    updated_at: 1797017181927,
  });
  const genuine = provider.verifyWebhook(Buffer.from(body), sign(body, ipnSecret));
  assert.equal(genuine.kind, "succeeded");
  assert.deepEqual(genuine.value.scope, productionScope);
  assert.equal(genuine.value.source.verification?.endpointId, "production-endpoint");
  assert.equal(genuine.value.source.decoderVersion, "nowpayments-direct-v1");
  assert.equal(JSON.stringify(genuine).includes(ipnSecret), false);
  // A verified notification only wakes an authenticated read; it never completes by itself.
  assert.equal(genuine.value.observation.kind, "unsupported");
  for (const [bytes, signature] of [
    [body, sign(body, sandboxIpnSecret)],
    [body.replace('"actually_paid":13.031147', '"actually_paid":130.31147'), sign(body, ipnSecret)],
    [body.replace('"order_id":"intent-1"', '"order_id":"intent-2"'), sign(body, ipnSecret)],
  ] as const) {
    assert.deepEqual(provider.verifyWebhook(Buffer.from(bytes), signature), {
      kind: "rejected",
      code: "permission_denied",
    });
  }
  for (const signature of ["", "00", sign(body, ipnSecret).slice(1)]) {
    assert.deepEqual(provider.verifyWebhook(Buffer.from(body), signature), {
      kind: "rejected",
      code: "validation",
    });
  }
  // The sandbox account's provider refuses the production signature, and the reverse holds above.
  // It keeps its historical decoder version, so existing sandbox receipt identities do not move.
  const sandbox = createNowPaymentsSandboxProvider({
    ...production,
    scope: { ...productionScope, environment: "sandbox" },
    webhook: { endpointId: "sandbox-endpoint", secret: sandboxIpnSecret },
    transport: unexpected,
  });
  assert.deepEqual(sandbox.verifyWebhook(Buffer.from(body), sign(body, ipnSecret)), {
    kind: "rejected",
    code: "permission_denied",
  });
  const sandboxReceipt = sandbox.verifyWebhook(Buffer.from(body), sign(body, sandboxIpnSecret));
  assert.equal(sandboxReceipt.kind, "succeeded");
  assert.equal(sandboxReceipt.value.source.decoderVersion, "nowpayments-direct-synthetic-v1");
  // Receipt ids are durable identities. The sandbox value is the one 0.6.0 computes for the same
  // bytes; neither may change without a migration.
  assert.equal(
    sandboxReceipt.value.source.receiptId,
    "0dc69a0c20a9a5a774a3cbcf7ac9da3f8b0d040b5514e3768c90a324a614dba3",
  );
  assert.equal(
    genuine.value.source.receiptId,
    "cb8913b2cc4583fdc8011e96f3f8cf5ae1d0134fdda6b1e99a7751fd3884c3d2",
  );
});

void test("production completes the fixed quote only from actually_paid, within 1% and never simulated", async () => {
  // 1% of the quoted 13.031147 USDT is 0.13031147, so 12.90083553 is the smallest accepted amount.
  const cases: readonly (readonly [Record<string, unknown>, string | undefined])[] = [
    [{ payment_status: "finished", actually_paid: 13.031147 }, "nowpayments-direct-quoted-v1"],
    [{ payment_status: "finished", actually_paid: 14 }, "nowpayments-direct-quoted-overpaid-v1"],
    [{ payment_status: "finished", actually_paid: 12.90083553 }, tolerated],
    [{ payment_status: "partially_paid", actually_paid: 12.90083553 }, tolerated],
    [{ payment_status: "finished", actually_paid: 12.90083552 }, undefined],
    [{ payment_status: "partially_paid", actually_paid: 6 }, undefined],
    [{ payment_status: "finished", actually_paid: 0 }, undefined],
    [{ payment_status: "finished", actually_paid: 0, actually_paid_at_fiat: 10.5 }, undefined],
    [{ payment_status: "finished", actually_paid: undefined }, undefined],
  ];
  for (const [changes, profile] of cases) {
    const label = JSON.stringify(changes);
    const run = await openProduction(100);
    try {
      const transaction = await run.settle({ ...changes, updated_at: at(1) });
      if (profile === undefined) {
        assert.equal(transaction.completion, undefined, label);
      } else {
        // Overpaid or not, one fixed quote is one paid period: the surplus is never credited.
        assert.equal(transaction.completion?.total.minorUnits, "1050", label);
        assert.equal(transaction.completion.source.apiProfile, profile, label);
        assert.deepEqual(transaction.flags, [], label);
      }
    } finally {
      await run.close();
    }
  }
});

void test("only a production payment that expired with nothing received is released, a failed one stays held", async () => {
  // NOWPayments does not document `failed` as final or say whether funds arrived, so a failed
  // payment reporting zero stays held for an operator, even after an in-flight deposit was seen.
  // An expiry that names an incoming transaction is held too, whatever `actually_paid` says.
  const failedUnpaid = { payment_status: "failed", actually_paid: 0 };
  for (const [earlier, last] of [
    [[], failedUnpaid],
    [[{ payment_status: "confirming", actually_paid: 4 }], failedUnpaid],
    [[], { payment_status: "expired", actually_paid: 0, payin_hash: "incoming-transaction" }],
  ] as const) {
    const run = await openProduction();
    try {
      for (const changes of earlier) {
        await run.settle({ ...changes, updated_at: at(1) });
      }
      const transaction = await run.settle({ ...last, updated_at: at(5) });
      assert.equal(transaction.completion, undefined);
      assert.ok(transaction.flags.includes("pending_adverse"));
      assert.ok(!transaction.flags.includes("unfunded_terminal"));
    } finally {
      await run.close();
    }
  }

  const run = await openProduction();
  try {
    let transaction = await run.settle({
      payment_status: "expired",
      actually_paid: 0,
      updated_at: at(1),
    });
    assert.equal(transaction.completion, undefined);
    assert.ok(transaction.flags.includes("pending_adverse"));
    assert.ok(transaction.flags.includes("unfunded_terminal"));
    // A late deposit seen in flight withdraws the release for good and never grants.
    transaction = await run.settle({
      payment_status: "confirming",
      actually_paid: 4,
      updated_at: at(5),
    });
    assert.ok(transaction.flags.includes("pending_adverse"));
    assert.ok(!transaction.flags.includes("unfunded_terminal"));
    assert.equal(transaction.completion, undefined);
  } finally {
    await run.close();
  }

  const provider = withFetch(unexpected);
  const notify = (changes: Record<string, unknown>) => {
    const body = JSON.stringify({
      ...waiting,
      order_id: "intent-1",
      updated_at: 1797017181927,
      ...changes,
    });
    const verified = provider.verifyWebhook(Buffer.from(body), sign(body, ipnSecret));
    assert.equal(verified.kind, "succeeded", body);
    return verified.value;
  };
  const unfunded = notify({ payment_status: "expired", actually_paid: 0 });
  assert.equal(unfunded.adverseUnfunded, true);
  assert.equal(unfunded.source.apiProfile, "nowpayments-direct-expired-unpaid-v1");
  for (const changes of [
    { payment_status: "failed", actually_paid: 0 },
    { payment_status: "failed", actually_paid: 0.5 },
    { payment_status: "expired", actually_paid: 0.01 },
    { payment_status: "expired", actually_paid: undefined },
    { payment_status: "expired", actually_paid: 0, payin_hash: "incoming-transaction" },
    { payment_status: "refunded", actually_paid: 0 },
    { payment_status: "finished", actually_paid: 0 },
  ]) {
    const held = notify(changes);
    assert.notEqual(held.adverseTransactionRef, undefined, JSON.stringify(changes));
    assert.equal(held.adverseUnfunded, undefined, JSON.stringify(changes));
  }
});
