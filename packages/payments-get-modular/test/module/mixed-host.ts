import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import {
  PaymentsConfiguration,
  paymentsConfiguration,
  paymentsGroup,
  paymentsModule,
  type PaymentsCapabilities,
} from "@agent-teams/payments-get-modular";
import {
  createPowerSyncGroup,
  type SyncCapabilities,
} from "@agent-teams/sync-foundation/get-modular";
import { assemblyFor, entriesOf, type Assembly } from "@get-modular/assembly";
import { smoke } from "@get-modular/conformance";
import { createScope } from "@get-modular/resources";
import { command, fixture } from "../features/payment-runtime/composition/fixtures.ts";

// The two public adapters must recognize values from this Host, even under pnpm.
function samePeer(entry: string, peer: string) {
  const adapter = createRequire(import.meta.resolve(entry));
  assert.equal(
    realpathSync(adapter.resolve(peer)),
    realpathSync(fileURLToPath(import.meta.resolve(peer))),
    `${entry} must resolve the Host's physical ${peer} instance`,
  );
}
for (const peer of ["@get-modular/core", "@get-modular/assembly", "@get-modular/resources"]) {
  samePeer("@agent-teams/payments-get-modular", peer);
}
samePeer("@agent-teams/sync-foundation/get-modular", "@get-modular/assembly");

interface Ports extends PaymentsCapabilities, SyncCapabilities {}
const api = assemblyFor<Ports>();
const payments = fixture("mixed-adapters");
let requests = 0;
const syncGroup = createPowerSyncGroup({
  table: "commands",
  decode: (requestId) => requestId,
  submit: async () => assert.fail("unexpected upload"),
  persistReceipt: async () => assert.fail("unexpected receipt"),
  fetchCredentials: async () => {
    requests += 1;
    return null;
  },
});
const [sync] = entriesOf([syncGroup]);
assert.ok(sync !== undefined);
const roots = { payments: paymentsModule, sync };
const inputs = { configuration: { [PaymentsConfiguration.id]: payments.options } };
function compose(assembly: Assembly<Ports>) {
  return assembly.prepare({
    profileId: "test/mixed-adapters",
    modules: [paymentsGroup, syncGroup],
    inputs: { configuration: paymentsConfiguration },
    roots,
  });
}

const missing = await api.prepare({
  profileId: "test/missing-configuration",
  modules: [paymentsGroup, syncGroup],
  roots,
});
assert.equal(missing.status, "failed");
assert.equal(missing.error.code, "assembly.prepare.unresolved-binding");
const plan = await compose(api);
assert.equal(plan.status, "prepared");
const { prepared } = plan;
const cancelledOwner = createScope({ name: "cancelled-host" });
async function runCancelled() {
  try {
    return await prepared.run({
      signal: AbortSignal.abort(),
      scope: cancelledOwner.resources,
      inputs,
    });
  } finally {
    assert.deepEqual(await cancelledOwner.control.close(), {
      complete: true,
      settled: true,
      debts: [],
    });
  }
}
const cancelled = await runCancelled();
assert.equal(cancelled.status, "cancelled");
assert.equal(cancelled.created.length, 0);

const steps = await smoke({ api, compose, inputs });
assert.deepEqual(
  steps.map((step) => step.outcome),
  ["succeeded", "failed", "cancelled", "failed", "cancelled"],
);
for (const step of steps) {
  assert.equal(step.report.complete, true);
}
assert.equal(requests, 0);
assert.equal(payments.calls(), 0);

const owner = createScope({ name: "installed-host" });
async function exercise() {
  try {
    const run = await prepared.run({
      inputs,
      signal: owner.resources.signal,
      scope: owner.resources,
    });
    assert.equal(run.status, "succeeded");
    assert.equal(run.created.length, 2);
    assert.equal(await run.roots.sync.fetchCredentials(), null);
    assert.equal(requests, 1);
    assert.equal((await run.roots.payments.checkout.startPurchase(command)).kind, "succeeded");
    assert.equal(payments.calls(), 1);
    return run.roots.payments;
  } finally {
    assert.deepEqual(await owner.control.close(), { complete: true, settled: true, debts: [] });
  }
}
const instance = await exercise();
assert.equal(instance.lifecycle().accepting, false);
await assert.rejects(instance.checkout.startPurchase({ ...command, requestKey: "closed" }));
assert.equal(payments.calls(), 1);
console.log("Installed Payments and Sync share one checked composition and close cleanly.");
