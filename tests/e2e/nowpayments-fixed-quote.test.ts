import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import test from "node:test";
import { Pool } from "pg";
import { createPayments, type OfferSnapshot, type PaymentScope } from "@agent-teams/payments-core";
import { createNowPaymentsProvider } from "@agent-teams/payments-nowpayments";
import { createNodePostgresPaymentDatabase } from "@agent-teams/payments-postgres/node-postgres";
import {
  createPostgresPaymentJobs,
  createPostgresPaymentStore,
  migratePaymentSchema,
} from "@agent-teams/payments-postgres";
import { sqlWakeupFixture } from "./queue-transport-fixture.ts";

/**
 * sortIpnValue creates the nested, recursively key-sorted value used to sign synthetic provider notifications.
 * The fixture keeps this implementation separate from the adapter so the integration test can detect matching bugs.
 */
function sortIpnValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    throw new Error("NOWPayments synthetic IPN arrays remain unqualified");
  }
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .toSorted()
        .map((key) => [key, sortIpnValue(record[key])]),
    );
  }
  return value;
}

// This scenario drives a nested fee notification through the PostgreSQL SDK store and native evidence owner.
// It checks retry after lost acknowledgment, process reconstruction, and duplicate delivery without
// another provider mutation.
void test(
  "fixed-quote direct provider uses PostgreSQL custody, lost ACK and restart",
  { timeout: 30_000 },
  async () => {
    const url = process.env["DATABASE_URL"];
    assert.ok(url !== undefined && url !== "");
    const pool = new Pool({ connectionString: url, max: 4, connectionTimeoutMillis: 1000 });
    const database = createNodePostgresPaymentDatabase(pool);
    const suffix = randomUUID().replaceAll("-", "").slice(0, 16),
      schema = `nowpayments_${suffix}`,
      wakeSchema = `nowpayments_wake_${suffix}`;
    const scope: PaymentScope = {
      applicationId: "independent",
      provider: "nowpayments",
      paymentAccountId: "fixture",
      environment: "sandbox",
    };
    const offer: OfferSnapshot = {
      applicationId: scope.applicationId,
      offerId: "quote",
      version: "1",
      policyVersion: "1",
      profile: "one_time",
      currency: "USD",
      allowZeroTotal: false,
      lines: [],
      fixedQuote: {
        quoteId: "quote",
        benefitSlotId: "slot",
        amount: { currency: "USD", minorUnits: "1250" },
      },
    };
    let creates = 0;
    let reads = 0;
    let readUnavailable = false;
    let orderId = "";
    let status = "waiting";
    const transport: typeof fetch = async (request, init) => {
      if (init?.method === "POST") {
        creates += 1;
        assert.equal(request, "https://api-sandbox.nowpayments.io/v1/payment");
        assert.ok(typeof init.body === "string");
        const command = JSON.parse(init.body) as Record<string, unknown>;
        assert.equal(command["price_amount"], "12.50");
        orderId = String(command["order_id"]);
      } else {
        reads += 1;
        assert.equal(request, "https://api-sandbox.nowpayments.io/v1/payment/p-1");
        if (readUnavailable) {
          return new Response(null, { status: 503 });
        }
      }
      return Response.json({
        payment_id: "p-1",
        order_id: orderId,
        price_currency: "usd",
        price_amount: "12.50",
        pay_currency: "usdttrc20",
        pay_amount: "12.50",
        pay_address: "syntheticDepositAddress",
        payment_status: status,
        updated_at: status === "waiting" ? "2026-12-06T10:00:00Z" : "2026-12-06T10:01:00Z",
        ...(status === "finished"
          ? { actually_paid: "12.50", actually_paid_at_fiat: "12.50" }
          : {}),
      });
    };
    const createProvider = () =>
      createNowPaymentsProvider({
        scope,
        apiKey: "synthetic-fixture",
        transport,
        webhook: { endpointId: "fixture", secret: "synthetic-secret" },
      });
    const wakeups = sqlWakeupFixture({ pool, schema: wakeSchema, paymentSchema: schema, scope });
    let jobs: ReturnType<typeof createPostgresPaymentJobs> | undefined;
    const open = async () => {
      jobs = createPostgresPaymentJobs({
        database,
        paymentSchema: schema,
        scope,
        transport: wakeups.transport,
        onError: (error) => assert.fail(error.message),
        cooldownSeconds: 1,
        maxCooldownSeconds: 2,
      });
      const store = await createPostgresPaymentStore({
        database,
        schema,
        scope,
        queue: jobs.queue,
      });
      const payments = createPayments({
        scope,
        producerNamespace: "nowpayments-fixture",
        provider: createProvider(),
        store,
        catalog: { resolveOffer: async () => offer },
      });
      await jobs.start({ payments, store });
      return payments;
    };
    let runtime: Awaited<ReturnType<typeof open>> | undefined;
    try {
      await migratePaymentSchema({ database, schema, scope });
      await wakeups.bootstrap();
      runtime = await open();
      await runtime.registerConsumer("consumer");
      const command = { buyerId: "buyer", offerId: "quote", requestKey: "first" };
      const purchase = await runtime.startPurchase(command);
      assert.equal(purchase.kind, "succeeded");
      assert.equal(creates, 1);
      assert.equal(
        (await runtime.readPurchase("buyer", purchase.value.intentId))?.transactions[0]?.completion,
        undefined,
      );
      status = "finished";
      const payload = {
        payment_id: "p-1",
        payment_status: status,
        pay_currency: "usdttrc20",
        fee: { currency: "trx", depositFee: 0.001, withdrawalFee: 0, serviceFee: 0.002 },
      };
      const body = JSON.stringify(payload);
      const signature = createHmac("sha512", "synthetic-secret")
        .update(JSON.stringify(sortIpnValue(payload)))
        .digest("hex");
      const notification = createProvider().verifyWebhook(Buffer.from(body), signature);
      assert.equal(notification.kind, "succeeded");
      assert.equal((await runtime.ingestVerifiedInput(notification.value)).kind, "succeeded");
      assert.equal(reads, 0, "Webhook T1 must precede all provider reads");
      readUnavailable = true;
      assert.equal((await wakeups.pump("inbox"))?.id, notification.value.inputId);
      assert.equal(reads, 1);
      assert.equal(
        (await runtime.readPurchase("buyer", purchase.value.intentId))?.transactions[0]?.completion,
        undefined,
      );
      // Lose the transport wakeup and reconstruct both runtime and worker from their durable owners.
      runtime.stop();
      await jobs?.stop();
      await jobs?.drain();
      await runtime.drain();
      await wakeups.empty();
      await pool.query(
        `UPDATE "${schema}".obligations SET next_attempt_at=clock_timestamp() WHERE kind='inbox'`,
      );
      readUnavailable = false;
      runtime = await open();
      await jobs?.repair();
      assert.equal((await wakeups.pump("inbox"))?.id, notification.value.inputId);
      assert.ok(await wakeups.pump("inbox"), "Authenticated GET has its own durable inbox work");
      assert.equal(reads, 2);
      const first = (await runtime.readPurchase("buyer", purchase.value.intentId))?.transactions[0]
        ?.completion;
      assert.ok(first);
      assert.equal(first.classification, "one_time");
      assert.deepEqual(first.total, offer.fixedQuote?.amount);
      assert.deepEqual(first.lines, []);
      const deliveries = await runtime.readDeliveries("consumer");
      assert.ok(deliveries.length > 0);
      runtime.stop();
      await jobs?.stop();
      await jobs?.drain();
      await runtime.drain();
      runtime = await open();
      assert.deepEqual(await runtime.startPurchase(command), purchase);
      assert.deepEqual(await runtime.readDeliveries("consumer"), deliveries);
      const duplicate = createProvider().verifyWebhook(Buffer.from(body), signature);
      assert.equal(duplicate.kind, "succeeded");
      assert.equal(duplicate.value.inputId, notification.value.inputId);
      const admission = await runtime.ingestVerifiedInput(duplicate.value);
      assert.equal(admission.kind, "succeeded");
      assert.equal(admission.value?.kind, "duplicate");
      assert.equal(await runtime.processInbox(duplicate.value.inputId), "duplicate");
      assert.equal(reads, 2, "A fresh verification of the same callback must not reopen work");
      assert.deepEqual(await runtime.readDeliveries("consumer"), deliveries);
      for (const message of deliveries) {
        assert.equal(
          await runtime.acknowledgeDelivery("consumer", message.messageId, message.bodyDigest),
          "acknowledged",
        );
        assert.equal(
          await runtime.acknowledgeDelivery("consumer", message.messageId, message.bodyDigest),
          "duplicate",
        );
      }
      await runtime.refreshPurchase("buyer", purchase.value.intentId);
      const final = (await runtime.readPurchase("buyer", purchase.value.intentId))?.transactions[0]
        ?.completion;
      assert.equal(final?.factId, first.factId);
      assert.equal(creates, 1);
      assert.deepEqual(await runtime.readDeliveries("consumer"), []);
    } finally {
      runtime?.stop();
      await jobs?.stop();
      await jobs?.drain();
      await runtime?.drain();
      await pool.query(`DROP SCHEMA IF EXISTS "${wakeSchema}" CASCADE`);
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await pool.end();
    }
  },
);
