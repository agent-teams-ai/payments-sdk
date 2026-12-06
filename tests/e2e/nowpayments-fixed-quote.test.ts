import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { Pool } from "pg";
import { createPayments, type OfferSnapshot, type PaymentScope } from "@agent-teams/payments-core";
import { createNowPaymentsProvider } from "@agent-teams/payments-nowpayments";
import { createNodePostgresPaymentDatabase } from "@agent-teams/payments-postgres/node-postgres";
import { createPostgresPaymentStore, migratePaymentSchema } from "@agent-teams/payments-postgres";

void test(
  "fixed-quote direct provider uses PostgreSQL custody, lost ACK and restart",
  { timeout: 30_000 },
  async () => {
    const url = process.env["DATABASE_URL"];
    assert.ok(url !== undefined && url !== "");
    const pool = new Pool({ connectionString: url, max: 4, connectionTimeoutMillis: 1000 });
    const database = createNodePostgresPaymentDatabase(pool);
    const schema = `nowpayments_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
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
        assert.equal(request, "https://api-sandbox.nowpayments.io/v1/payment/p-1");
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
    const open = async () =>
      createPayments({
        scope,
        producerNamespace: "nowpayments-fixture",
        provider: createNowPaymentsProvider({
          scope,
          apiKey: "synthetic-fixture",
          transport,
          webhook: { endpointId: "fixture", secret: "synthetic-secret" },
        }),
        store: await createPostgresPaymentStore({ database, schema, scope }),
        catalog: { resolveOffer: async () => offer },
      });
    let runtime: Awaited<ReturnType<typeof open>> | undefined;
    try {
      await migratePaymentSchema({ database, schema, scope });
      runtime = await open();
      await runtime.registerConsumer("consumer");
      const command = { buyerId: "buyer", offerId: "quote", requestKey: "first" };
      const purchase = await runtime.startPurchase(command);
      assert.equal(purchase.kind, "succeeded");
      assert.equal(creates, 1);
      await runtime.refreshPurchase("buyer", purchase.value.intentId);
      assert.equal(
        (await runtime.readPurchase("buyer", purchase.value.intentId))?.transactions[0]?.completion,
        undefined,
      );
      status = "finished";
      await runtime.refreshPurchase("buyer", purchase.value.intentId);
      const first = (await runtime.readPurchase("buyer", purchase.value.intentId))?.transactions[0]
        ?.completion;
      assert.ok(first);
      assert.equal(first.classification, "one_time");
      assert.deepEqual(first.total, offer.fixedQuote?.amount);
      assert.deepEqual(first.lines, []);
      const deliveries = await runtime.readDeliveries("consumer");
      assert.ok(deliveries.length > 0);
      runtime.stop();
      await runtime.drain();
      runtime = await open();
      assert.deepEqual(await runtime.startPurchase(command), purchase);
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
      await runtime?.drain();
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await pool.end();
    }
  },
);
