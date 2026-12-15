import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher, install } from "undici";
import { createPaddleProvider } from "../../../src/index.ts";
import type { Field, OfferSnapshot, PaymentScope, ProviderLine } from "@agent-teams/payments-core";
import type { ProviderResult } from "@agent-teams/payments-core/provider";
import {
  eventFixture,
  fixturePeriod,
  paddleIds,
  planChangeTransactionFixture,
  responseFixture,
  subscriptionFixture,
  type FixtureObject,
} from "./fixtures.ts";

const scope: PaymentScope = {
  applicationId: "app-a",
  provider: "paddle",
  paymentAccountId: "merchant-fixture",
  environment: "sandbox",
};
const secret = "synthetic-destination-secret";
const target: OfferSnapshot = {
  applicationId: "app-a",
  offerId: "monthly-pro",
  version: "1",
  policyVersion: "1",
  profile: "monthly",
  currency: "USD",
  allowZeroTotal: false,
  lines: [{ providerPriceRef: paddleIds.targetPrice, benefitSlotId: "included", quantity: 1 }],
};
const subscriptionPath = `/subscriptions/${paddleIds.subscription}`;
function sign(body: string, timestamp = Math.floor(Date.now() / 1000)): string {
  return `ts=${timestamp};h1=${createHmac("sha256", secret).update(`${timestamp}:${body}`).digest("hex")}`;
}
function succeeded<T>(result: ProviderResult<T>): T {
  assert.equal(result.kind, "succeeded");
  return result.value;
}
function value<T>(field: Field<T>): T {
  assert.equal(field.presence, "known");
  return field.value;
}
function usd(minorUnits: string): Readonly<{ currency: string; minorUnits: string }> {
  return { currency: "USD", minorUnits };
}
function paddleError(code: string): Record<string, unknown> {
  return {
    error: {
      type: "request_error",
      code,
      detail: "Synthetic refusal",
      documentation_url: `https://developer.paddle.com/errors/subscriptions/${code}`,
      errors: null,
    },
  };
}

void test("Paddle plan change sends one target item and decodes the prorated charge", async (t) => {
  const globalNames = ["fetch", "Headers", "Response", "Request", "FormData"] as const;
  const savedGlobals = globalNames.map(
    (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
  );
  const savedDispatcher = getGlobalDispatcher();
  install();
  const agent = new MockAgent();
  agent.disableNetConnect();
  setGlobalDispatcher(agent);
  const pool = agent.get("https://sandbox-api.paddle.com");
  const provider = createPaddleProvider({
    scope,
    apiKey: "synthetic-noncredential",
    apiVersion: 1,
    webhook: { endpointId: "fixture-destination", secret, apiVersion: 1 },
  });
  const change = (billing: "prorated_now" | "next_renewal", attemptId: string) =>
    provider.changePlan({
      subscriptionRef: paddleIds.subscription,
      billing,
      targetOffer: target,
      attemptId,
    });
  try {
    await t.test("each timing maps to its proration mode and payment-failure rule", async () => {
      const expected = {
        prorated_now: {
          items: [{ price_id: paddleIds.targetPrice, quantity: 1 }],
          proration_billing_mode: "prorated_immediately",
          on_payment_failure: "prevent_change",
        },
        next_renewal: {
          items: [{ price_id: paddleIds.targetPrice, quantity: 1 }],
          proration_billing_mode: "do_not_bill",
        },
      };
      assert.deepEqual(provider.capabilities.planChange, ["prorated_now", "next_renewal"]);
      for (const billing of ["prorated_now", "next_renewal"] as const) {
        pool
          .intercept({
            path: subscriptionPath,
            method: "PATCH",
            body: (body) => {
              // Paddle replaces the item list, so the old price must not be sent; no custom data.
              assert.deepEqual(JSON.parse(body), expected[billing]);
              return true;
            },
          })
          .reply(200, responseFixture(subscriptionFixture({ priceRef: paddleIds.targetPrice })));
        assert.deepEqual(await change(billing, `attempt-${billing}`), {
          kind: "succeeded",
          value: { billing, providerPriceRef: paddleIds.targetPrice },
        });
      }
    });

    await t.test("only the requested single item proves the change", async () => {
      const applied = subscriptionFixture({ priceRef: paddleIds.targetPrice });
      const unproven: readonly (readonly [string, FixtureObject])[] = [
        ["old-item", subscriptionFixture()],
        ["other-subscription", { ...applied, id: "sub_01j00000000000000000000099" }],
        ["two-seats", subscriptionFixture({ priceRef: paddleIds.targetPrice, quantity: 2 })],
      ];
      for (const [name, body] of unproven) {
        pool
          .intercept({ path: subscriptionPath, method: "PATCH" })
          .reply(200, responseFixture(body));
        assert.deepEqual(
          await change("prorated_now", `attempt-${name}`),
          {
            kind: "outcome_unknown",
          },
          name,
        );
      }
      pool
        .intercept({ path: subscriptionPath, method: "PATCH" })
        .replyWithError(new Error("simulated response loss after provider effect"));
      assert.deepEqual(await change("prorated_now", "attempt-lost"), { kind: "outcome_unknown" });
    });

    await t.test("documented refusals are known nonexecution with a stable code", async () => {
      for (const [providerCode, code] of [
        ["subscription_update_when_past_due", "conflict"],
        ["subscription_payment_declined", "payment_declined"],
        ["subscription_locked_renewal", "conflict"],
        ["subscription_new_items_not_valid", "catalog_mismatch"],
      ] as const) {
        pool
          .intercept({ path: subscriptionPath, method: "PATCH" })
          .reply(400, paddleError(providerCode));
        assert.deepEqual(await change("prorated_now", `attempt-${providerCode}`), {
          kind: "rejected",
          code,
          diagnostic: { providerCode },
        });
      }
      // A refusal the adapter does not know may still have applied the change.
      pool
        .intercept({ path: subscriptionPath, method: "PATCH" })
        .reply(400, paddleError("future_subscription_refusal"));
      assert.equal((await change("prorated_now", "attempt-unknown-code")).kind, "outcome_unknown");
    });

    await t.test("invalid commands never reach Paddle", async () => {
      assert.deepEqual(
        await provider.changePlan({
          subscriptionRef: "sub_invalid",
          billing: "prorated_now",
          targetOffer: target,
          attemptId: "attempt-invalid",
        }),
        { kind: "rejected", code: "validation" },
      );
      assert.deepEqual(
        await provider.changePlan({
          subscriptionRef: paddleIds.subscription,
          billing: "prorated_now",
          targetOffer: { ...target, profile: "one_time" },
          attemptId: "attempt-one-time",
        }),
        { kind: "rejected", code: "catalog_mismatch" },
      );
    });

    await t.test("raw and mapped subscription_update charges keep the credit line", async () => {
      const changedAt = "2026-10-16T12:00:00.123456Z";
      const data = planChangeTransactionFixture({ changedAt });
      const body = JSON.stringify(eventFixture("transaction.completed", data));
      const raw = succeeded(await provider.verifyWebhook(body, sign(body)));
      pool
        .intercept({
          path: (path) =>
            new URL(path, "https://sandbox-api.paddle.com").pathname ===
            `/transactions/${paddleIds.transaction}`,
          method: "GET",
        })
        .reply(200, responseFixture(data));
      const mapped = succeeded(await provider.readTransactionInput(paddleIds.transaction));
      const terms = { rate: "0.5", period: { startsAt: changedAt, endsAt: fixturePeriod.ends_at } };
      for (const input of [raw, mapped]) {
        assert.equal(input.observation.kind, "transaction");
        assert.equal(value(input.observation.origin), "subscription_update");
        assert.deepEqual(value(input.observation.total), usd("600"));
        const [charge, credit] = value(input.observation.lines) as ProviderLine[];
        assert.ok(charge && credit);
        assert.equal(charge.providerPriceRef, paddleIds.targetPrice);
        assert.equal(charge.quantity, 1);
        assert.deepEqual(charge.amount, usd("1200"));
        assert.deepEqual(charge.breakdown, {
          subtotal: usd("1000"),
          discount: usd("0"),
          tax: usd("200"),
        });
        assert.deepEqual(charge.prorationTerms, terms);
        assert.deepEqual(value(charge.proration), true);
        assert.equal(credit.providerPriceRef, paddleIds.price);
        assert.equal(credit.quantity, -1);
        assert.deepEqual(credit.amount, usd("-600"));
        assert.deepEqual(credit.breakdown, {
          subtotal: usd("-500"),
          discount: usd("0"),
          tax: usd("-100"),
        });
        assert.deepEqual(credit.prorationTerms, terms);
      }
    });

    await t.test(
      "first-minute full units with null proration retain their observed price proof",
      async () => {
        // Match the sandbox API1 shape, including a credit line whose tax is also negative.
        const data = planChangeTransactionFixture({
          changedAt: fixturePeriod.starts_at,
          charge: { subtotal: "2000", tax: "178" },
          credit: { subtotal: "-1000", tax: "-89" },
        });
        const items = data["items"] as FixtureObject[];
        const lines = (data["details"] as FixtureObject)["line_items"] as FixtureObject[];
        for (const item of items) {
          item["proration"] = null;
          (item["price"] as FixtureObject)["tax_mode"] = "location";
        }
        for (const line of lines) {
          line["proration"] = null;
        }
        const read = async () => {
          const body = JSON.stringify(eventFixture("transaction.completed", data));
          const input = succeeded(await provider.verifyWebhook(body, sign(body)));
          assert.equal(input.observation.kind, "transaction");
          return value(input.observation.lines);
        };
        assert.deepEqual(
          (await read()).map((line) => [value(line.proration), line.fullPeriodUnitCreatedAt]),
          [
            [false, fixturePeriod.starts_at],
            [false, fixturePeriod.starts_at],
          ],
        );
        pool
          .intercept({
            path: (path) =>
              new URL(path, "https://sandbox-api.paddle.com").pathname ===
              `/transactions/${paddleIds.transaction}`,
            method: "GET",
          })
          .reply(200, responseFixture(data));
        const mapped = succeeded(await provider.readTransactionInput(paddleIds.transaction));
        assert.equal(mapped.observation.kind, "transaction");
        assert.deepEqual(
          value(mapped.observation.lines).map((line) => line.fullPeriodUnitCreatedAt),
          [fixturePeriod.starts_at, fixturePeriod.starts_at],
        );
        for (const line of lines) {
          delete line["proration"];
        }
        assert.deepEqual(
          (await read()).map((line) => [value(line.proration), line.fullPeriodUnitCreatedAt]),
          [
            [false, fixturePeriod.starts_at],
            [false, fixturePeriod.starts_at],
          ],
        );
        data["created_at"] = "2026-10-01T00:01:00.123456Z";
        assert.ok((await read()).every((line) => line.fullPeriodUnitCreatedAt === undefined));
        const originalPeriod = data["billing_period"];
        data["billing_period"] = {
          starts_at: "2026-10-01T00:00:59.123456789Z",
          ends_at: fixturePeriod.ends_at,
        };
        for (const [createdAt, proven] of [
          ["2026-10-01T00:00:59.123456788Z", false],
          ["2026-10-01T00:01:00.000000001Z", true],
          ["2026-10-01T01:01:59.123456788+01:00", true],
          ["2026-10-01T00:01:59.123456789Z", false],
          ["2026-10-01T00:01:59.123456790Z", false],
        ] as const) {
          data["created_at"] = createdAt;
          assert.deepEqual(
            (await read()).map((line) => line.fullPeriodUnitCreatedAt),
            [proven ? createdAt : undefined, proven ? createdAt : undefined],
          );
        }
        data["billing_period"] = originalPeriod;
        data["created_at"] = fixturePeriod.starts_at;
        const charge = lines[0] as FixtureObject;
        (charge["totals"] as FixtureObject)["subtotal"] = "1999";
        assert.equal((await read())[0]?.fullPeriodUnitCreatedAt, undefined);
        (charge["totals"] as FixtureObject)["subtotal"] = "2000";
        (charge["totals"] as FixtureObject)["discount"] = "1";
        assert.equal((await read())[0]?.fullPeriodUnitCreatedAt, undefined);
        (charge["totals"] as FixtureObject)["discount"] = "0";
        delete (items[0] as FixtureObject)["proration"];
        assert.equal((await read())[0]?.fullPeriodUnitCreatedAt, undefined);
      },
    );

    await t.test("a credit line with a positive amount is not decoded as a credit", async () => {
      const data = planChangeTransactionFixture({ credit: { subtotal: "500", tax: "100" } });
      const body = JSON.stringify(eventFixture("transaction.completed", data));
      const raw = succeeded(await provider.verifyWebhook(body, sign(body)));
      assert.equal(raw.observation.kind, "transaction");
      assert.equal(raw.observation.lines.presence, "unknown");
    });
    agent.assertNoPendingInterceptors();
  } finally {
    await agent.close();
    setGlobalDispatcher(savedDispatcher);
    for (const [name, descriptor] of savedGlobals) {
      if (descriptor === undefined) {
        Reflect.deleteProperty(globalThis, name);
      } else {
        Object.defineProperty(globalThis, name, descriptor);
      }
    }
  }
});
