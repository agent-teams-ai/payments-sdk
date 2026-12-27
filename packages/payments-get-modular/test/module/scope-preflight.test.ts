import assert from "node:assert/strict";
import test from "node:test";
import {
  assemblyFor,
  declareModule,
  defineContract,
  implement,
  type CapabilitiesOf,
} from "@get-modular/assembly";
import { createScope } from "@get-modular/resources";
import {
  PaymentsConfiguration,
  paymentsConfiguration,
  paymentsGroup,
  paymentsModule,
  type PaymentsCapabilities,
} from "../../src/index.ts";
import { command, fixture } from "../features/payment-runtime/composition/fixtures.ts";

const Witness = defineContract<Readonly<{ value: number }>>()({
  id: "aaa-scope-witness/value",
  revision: 1,
});
interface Ports extends PaymentsCapabilities, CapabilitiesOf<typeof Witness> {}

void test("invalid run scopes refuse before any selected factory; authentic scope preserves payment calls", async () => {
  const host = fixture();
  let calls = 0;
  const witness = implement<Ports>()(
    declareModule({
      moduleId: "aaa-scope-witness/module",
      implementationId: "aaa-scope-witness/default",
      owner: { authority: "aaa-scope-witness", path: ["module"] },
      provides: [Witness.provide()],
      slots: [],
    }),
    async () => {
      calls += 1;
      return { instance: undefined, capabilities: { [Witness.id]: { value: 1 } } };
    },
  );
  const plan = await assemblyFor<Ports>().prepare({
    profileId: "test/payments-scope-preflight",
    modules: [witness, paymentsGroup],
    inputs: { configuration: paymentsConfiguration },
    roots: { witness, payments: paymentsModule },
  });
  assert.equal(plan.status, "prepared");
  const inputs = { configuration: { [PaymentsConfiguration.id]: host.options } };
  const closed = createScope({ name: "closed-attempt" });
  assert.equal((await closed.control.close()).complete, true);
  for (const invalid of [undefined, {}, closed.control, closed.resources]) {
    // Emulate an untyped JS caller at the boundary; production code never forges a facet.
    const refused = await plan.prepared.run({ scope: invalid as never, inputs });
    assert.equal(refused.status, "failed");
    assert.equal(refused.phase, "context");
    assert.equal(refused.code, "assembly.run.invalid-context");
    assert.deepEqual(refused.created, []);
    assert.equal("roots" in refused, false);
    assert.equal(calls, 0);
    assert.equal(host.calls(), 0);
  }
  const attempt = createScope({ name: "valid-attempt" });
  try {
    const run = await plan.prepared.run({ scope: attempt.resources, inputs });
    assert.equal(run.status, "succeeded");
    assert.equal(calls, 1);
    assert.equal((await run.roots.payments.checkout.startPurchase(command)).kind, "succeeded");
    assert.equal(host.calls(), 1);
  } finally {
    assert.deepEqual(await attempt.control.close(), { complete: true, settled: true, debts: [] });
  }
});
