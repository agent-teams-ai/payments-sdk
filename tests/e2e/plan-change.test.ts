/** Plan change through the real Paddle SDK, PostgreSQL custody and both example Hosts. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  paddleIds,
  planChangeTransactionFixture,
  responseFixture,
  subscriptionFixture,
  transactionFixture,
} from "../fixtures/paddle/fixtures.ts";
import type { FixtureObject } from "../fixtures/paddle/fixtures.ts";
import {
  emulatePaddle,
  hostKinds,
  identifier,
  lifecycle,
  periods,
  subscriptionContext,
  success,
} from "./subscription-credits-fixture.ts";

function subscriptionPath(value: string): boolean {
  return (
    new URL(value, "https://sandbox-api.paddle.com").pathname ===
    `/subscriptions/${paddleIds.subscription}`
  );
}
function upgraded(version: string): FixtureObject {
  return {
    ...subscriptionFixture({ status: "active", version, priceRef: paddleIds.targetPrice }),
    current_billing_period: periods[0],
    next_billed_at: periods[0].ends_at,
  };
}
const unavailable = {
  error: {
    type: "api_error",
    code: "service_unavailable",
    detail: "Synthetic unavailable",
    documentation_url: "https://developer.paddle.com/errors/shared/service_unavailable",
  },
  meta: { request_id: "synthetic-plan-change-read" },
};

void test(
  "an immediate upgrade is sent once, completes once and a refused one is never sent later, at both hosts",
  { timeout: 60_000 },
  async (t) => {
    const emulation = emulatePaddle();
    try {
      for (const kind of hostKinds) {
        await t.test(kind, async () => {
          const context = await subscriptionContext(kind, emulation);
          try {
            await context.register();
            const checkout = await context.purchase("monthly", paddleIds.transaction);
            await context.observe(
              "transaction.completed",
              transactionFixture({ intentId: checkout.intentId }),
            );
            await context.observe(
              "subscription.activated",
              lifecycle("active", "2026-10-01T00:00:01Z"),
            );
            await context.flush();
            const bindingId = (await context.payments.readPurchase("buyer-a", checkout.intentId))
              ?.intent.subscriptionBasisId;
            assert.ok(typeof bindingId === "string" && bindingId !== "");
            const grants = async () =>
              (await context.credit.decisions()).map((row) => [
                row.body.bucket,
                row.body.status,
                row.body.allocated,
              ]);
            const creditsBefore = await grants();
            const command = (requestKey: string) => ({
              buyerId: "buyer-a",
              bindingId,
              requestKey,
              offerId: "pro",
              billing: "prorated_now" as const,
            });
            context.setNow("2026-10-16T12:00:00Z");

            // The authority read fails: the stored refusal leaves nothing for the job runner.
            emulation.api
              .intercept({ path: subscriptionPath, method: "GET" })
              .reply(503, unavailable);
            assert.deepEqual(await context.payments.changePlan(command("read-failed")), {
              kind: "rejected",
              code: "unavailable",
            });
            assert.equal((await context.payments.repair(100)).prepared, 0);

            emulation.api
              .intercept({ path: subscriptionPath, method: "GET" })
              .reply(200, responseFixture(lifecycle("active", "2026-10-16T11:59:00Z")));
            const bodies: unknown[] = [];
            emulation.api
              .intercept({ path: subscriptionPath, method: "PATCH" })
              .reply(200, (request) => {
                assert.ok(typeof request.body === "string");
                bodies.push(JSON.parse(request.body));
                return responseFixture(upgraded("2026-10-16T12:00:00.5Z"));
              });
            const outcome = { billing: "prorated_now", providerPriceRef: paddleIds.targetPrice };
            assert.deepEqual(
              success(await context.payments.changePlan(command("upgrade"))),
              outcome,
            );
            assert.deepEqual(bodies, [
              {
                items: [{ price_id: paddleIds.targetPrice, quantity: 1 }],
                proration_billing_mode: "prorated_immediately",
                on_payment_failure: "prevent_change",
              },
            ]);

            // The charge overtakes the subscription update; the dispatch commit already
            // recorded the change in PostgreSQL, so it classifies.
            const chargeRef = identifier("txn", 40);
            await context.observe("transaction.completed", {
              ...planChangeTransactionFixture({ id: chargeRef, version: "2026-10-16T12:00:01Z" }),
              custom_data: null,
            });
            await context.payments.repair(100);
            await context.observe("subscription.updated", upgraded("2026-10-16T12:00:02Z"));
            await context.payments.repair(100);
            const charge = (
              await context.payments.readPurchase("buyer-a", checkout.intentId)
            )?.transactions.find((item) => item.transactionRef === chargeRef);
            const completion = charge?.completion;
            assert.equal(completion?.classification, "plan_change", JSON.stringify(charge?.flags));
            assert.equal(completion.offer.offerId, "pro");
            assert.equal(completion.total.minorUnits, "600");
            assert.equal(completion.lines[0]?.breakdown?.subtotal.minorUnits, "1000");
            assert.equal(completion.planChange?.sourceOffer.offerId, "monthly");

            // The same request replays its answer without a second provider call.
            assert.deepEqual(
              success(await context.payments.changePlan(command("upgrade"))),
              outcome,
            );
            assert.equal(bodies.length, 1);
            await context.flush();
            assert.equal((await context.payments.repair(100)).prepared, 0);
            // The reference consumers accept the fact; a plan change grants no new credits.
            assert.deepEqual(await grants(), creditsBefore);
          } finally {
            await context.close();
          }
        });
      }
    } finally {
      await emulation.close();
    }
  },
);
