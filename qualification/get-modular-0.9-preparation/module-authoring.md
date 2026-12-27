---
id: GUIDE-MODULE-AUTHORING
type: architecture
status: active
owner: architecture
summary: How to add and grow features and Get Modular modules in the Consumer Module Standard layout, with compiled examples.
related:
  - ARCH-COMMON-ASSEMBLY
  - ADR-0034
  - ADR-0036
  - ADR-0041
  - ADR-0037
---

# Module authoring guide

## 0. How to use this guide; rules at a glance

This guide is for agents and people who write or review features and Get Modular
modules. The [Consumer Module Standard](../architecture/common-assembly.md#consumer-module-standard)
(the CMS) holds the normative rules; this guide holds the how-to and repeats a rule
only as a one-line summary with a link. Pin both at the same commit. Where they
differ, the CMS wins and the guide has a bug.

Every complete example below is compiled by `tests/assembly/consumer-standard-examples.test.ts`
on each distinct supported compiler version and both module resolutions, so the code is what you
should copy. The example project has the features `infra`, `orders` and `billing`;
`orders` has the sub-feature `discounts`. `orders` `checkout` uses `Discounts`
(downward), `discounts` uses `OrderLines` from `orders` (upward), and `billing`
uses `Discounts` through the republication in `orders.contracts.ts`. Identities use
`acme/...`.

| I want to | Section |
| --- | --- |
| understand the model and where files go | 1 |
| start a feature or decide on a sub-feature | 2 |
| add a module | 3 |
| write a declaration, inputs or two implementations | 4 |
| use another feature | 5 |
| build a port | 6, 10 |
| write a use case or domain rule | 7 |
| split a growing feature | 8 |
| release resources | 9 |
| write a fake or a contract suite | 11 |
| bind an optional, `many` or ambiguous slot | 12 |
| list modules in groups and the root | 13 |
| pass per-run data or a Host singleton | 14 |
| read an error | 15 |
| change a contract or upgrade Get Modular | 16 |
| test a module, a feature or a root | 17 |
| follow the packed Node/browser authoring reference | [executed reference](consumer-quickstart.md#portable-module-authoring-reference) |
| check what I must not do | 19 |
| communicate changes, request a command or follow asynchronous data | [21](#21-module-communication) |

The rules of the consumer `AGENTS.md` block, each with its CMS rule and the section
that shows it:

1. Feature layout, sub-features private to the parent: [layout](../architecture/common-assembly.md#feature-layout-and-implementation-form), sections 1 and 8.
2. Use cases take port types; only `composition/` and tests import Get Modular: [layout](../architecture/common-assembly.md#feature-layout-and-implementation-form), section 7.
3. A module is a declaration file and a module file: [packages](../architecture/common-assembly.md#module-packages-and-contracts), sections 3 and 4.
4. Ports are factory functions; `smoke` and `isolate` fail on prototype methods: [testing rule 7](../architecture/common-assembly.md#testing-modules), sections 6 and 10.
5. Port types are function-typed properties; change a contract in place: [contracts](../architecture/common-assembly.md#module-packages-and-contracts), section 16.
6. One group line per module, the root lists feature groups, use only visible features: [groups](../architecture/common-assembly.md#feature-groups), sections 5 and 13.
7. One oracle line per provided capability, rows for non-completed slots: [testing rule 6](../architecture/common-assembly.md#testing-modules), sections 12 and 17.
8. The feature card and the split recipes: sections 2 and 8.
9. The forbidden list and codemod upgrades: sections 16 and 19.

## 1. The model: features as LEGO bricks

The goal in five lines: features are independent bricks; they connect only through
contracts; each is tested alone with the fakes of its contract owners; a brick can
be replaced by another that passes the contract suite; and the root only assembles
feature groups.

The artifacts and who owns them:

| Artifact | What it is | Owner |
| --- | --- | --- |
| port type | function-typed properties describing one capability | the contract owner |
| descriptor and feature map | `defineContract` value and the interface that lists a feature's capabilities | the contract owner, in `composition/<feature>.contracts.ts` |
| declaration | `declareModule` value: provides and slots | the module, in `<module>.declaration.ts` |
| module entry | `implement` value made with a factory | the module, in `<module>.module.ts` |
| feature group | `group` value listing the feature's entries and sub-feature groups | the feature, in `<feature>.group.ts` |
| input | a slot-free declaration whose value each run supplies | the feature that needs it |
| root | a function of `Assembly` that lists feature groups | the Host composition |
| oracle part | hand-written pins and rows | the feature's tests |
| fake and suite | a typed fake and `contractSuite` | the contract owner, in `testing.ts` |

The tree of the example project (feature roles from the Feature Module Standard; a
sub-feature has the same layout under `features/`, to any depth):

```text
src/
  composition/acme.root.ts
  features/
    infra/        contracts/ adapters/outbound/ composition/
    billing/      contracts/ application/{ports,use-cases}/ composition/
    orders/
      contracts/ application/{ports,use-cases}/ composition/
      features/
        discounts/   contracts/ domain/ application/{ports,use-cases}/ composition/
tests/
  features/<path mirrors src/features>/   (wiring parts, testing.ts, tests)
  module/acme.root.test.ts
```

What each file may import, who may see whom, and what checks it:

| File | May import | Checked by |
| --- | --- | --- |
| `contracts/`, `domain/`, `application/`, `adapters/` | no `@get-modular/*`; `application/` and `domain/` not even `contracts/` | oxlint (the `@get-modular/*` ban), the consumer's Feature Module Standard checks (the `contracts/` ban), review |
| `composition/<m>.declaration.ts` | `declareModule`, cardinality helpers, descriptor files | oxlint, `checkModuleLayout` |
| `composition/<m>.module.ts` | `implement`, `scoped`, its declaration, its use cases, adapters, port types, its own map | oxlint size limit, review |
| `composition/<f>.contracts.ts` | `defineContract`, port types, `import type` of the maps of visible features, republication | review |
| tests | their own code, the public surfaces and `testing.ts` of features they may see, Get Modular | review |

A feature may see its direct sub-features (downward), its ancestors (upward) and the
siblings of itself and of its ancestors (lateral). A sub-feature is private to its
parent: outsiders use the parent's republication. Downward and lateral edges must
stay acyclic. The shared checks are wired by the consumer, never copied from a
script: the Feature Module Standard package or the consumer's own checker for
feature edges, the Engineering Foundation baseline and size budgets, and
`checkModuleLayout` from `@get-modular/conformance` for the Get Modular rules
(orphan modules, group trees, descriptor paths, use-case exports). The oxlint rules
are the snippet in the CMS; the preset is not shipped.

Wiring the layout checks: the consumer collects production files only (never tests),
resolves each import to a repository-relative path and marks it `type` or `value`,
records the runtime exports of every `application/use-cases` file, and drops Node
builtins; then one call checks the Get Modular layout rules, and the report carries
the feature and module counts for the growth report. See "Check source layout with
`checkModuleLayout`" in the conformance README.

```text
const records = collectLayoutRecords("src");   // the consumer's own collector
const report = checkModuleLayout(records);     // throws conformance.layout.violation
console.log(report.modulesPerFeature);
```

A root file is `src/composition/<root>.root.ts`. The example project's root (all of it in
`composition/`):

<!-- module-authoring-example: project -->

```ts
// src/composition/acme.root.ts
import type { Assembly } from "@get-modular/assembly";
import { billingGroup } from "../features/billing/composition/billing.group.js";
import { invoicingModule } from "../features/billing/composition/invoicing.module.js";
import type { BillingCapabilities } from "../features/billing/composition/billing.contracts.js";
import { infraGroup } from "../features/infra/composition/infra.group.js";
import type { InfraCapabilities } from "../features/infra/composition/infra.contracts.js";
import { checkoutModule } from "../features/orders/composition/checkout.module.js";
import type { OrdersCapabilities } from "../features/orders/composition/orders.contracts.js";
import { ordersGroup } from "../features/orders/composition/orders.group.js";

// The root map extends the maps of the top-level features, one member per line.
export interface AcmeCapabilities extends
  BillingCapabilities,
  InfraCapabilities,
  OrdersCapabilities {}

// Top-level feature groups, sorted, and the root's own entries: nothing else, nothing conditional.
// The root imports a module only to name it in `roots`; the entries stay listed in their groups.
export const acmeModules = [
  billingGroup,
  infraGroup,
  ordersGroup,
] as const;

export function composeAcme(api: Assembly<AcmeCapabilities>) {
  return api.prepare({
    profileId: "acme/production",
    modules: acmeModules,
    roots: { invoices: invoicingModule, orders: checkoutModule },
  });
}
```

## 2. Designing a feature

A feature is a cohesive capability, never one per class or endpoint. A module is a
composition seam: a separately replaceable capability, own resources or own
lifecycle; the CMS says a parser, mapper or class is not a graph node merely because
it is new. A use case is one operation. Publish the contracts others need and keep
the rest as ports of your own `application/ports/`.

Identities follow the [CMS rules](../architecture/common-assembly.md#identity-and-namespaces):
`<product>/<context>/<name>`, and `<product>/<feature>/<sub-feature>/<name>` for a
module created in a sub-feature.

Top-level feature or sub-feature? A package is a unit of reuse and distribution; a
feature at any depth is a unit of meaning and ownership. Nest a tightly bound part
that moves with its parent; keep independent parts as siblings.

Write the feature card in the feature's `README.md` when you create it and update it
with each module. It is a `## Feature card` section with these fields; a consumer's layout
check may reject a feature README without that section (TEST's does):

```markdown
## Feature card

- Purpose: <one sentence>
- Parent: <parent feature, or none>
- Publishes: <capability id> r<revision> - <who uses it>
- Consumes: <capability id> r<revision> from <feature>
- Modules: <implementation id> - <what it does>
- Sub-features: <name> - <what it does>, or none
- Expected growth: <what will probably be added>
- Likely split seams: <part> as a <sub-feature or sibling feature> (contract: <name>)
- Split signals now: <modules>/12 modules, <use cases>/20 use cases, depth <n>/3, aggregates: <names>
```

Filled cards for `orders` and its sub-feature `discounts`:

```markdown
## Feature card

- Purpose: take an order from basket to a priced receipt.
- Parent: none
- Publishes: acme/orders/orders r1 - the root (checkout)
- Publishes: acme/orders/order-lines r1 - discounts
- Publishes: acme/orders/discounts/discounts r1 (republished) - billing
- Consumes: acme/infra/clock r1 from infra
- Modules: acme/orders/checkout/default - prices and stamps an order; acme/orders/order-lines/memory - order lines
- Sub-features: discounts - price after discounts for the order size
- Expected growth: payment intents, order history
- Likely split seams: payment intents as a sibling feature (contract: PaymentIntents)
- Split signals now: 2/12 modules, 1/20 use cases, depth 1/3, aggregates: order
```

```markdown
## Feature card

- Purpose: price an order after discounts for its size.
- Parent: orders
- Publishes: acme/orders/discounts/discounts r1 - orders, billing (through the republication)
- Consumes: acme/orders/order-lines r1 from orders (upward)
- Modules: acme/orders/discounts/pricing/default - applies the size discount
- Sub-features: none
- Expected growth: coupon codes
- Likely split seams: coupons as a sibling feature (contract: Coupons)
- Split signals now: 1/12 modules, 1/20 use cases, depth 2/3, aggregates: none
```

The first module is the one that provides the feature's main capability; add it by
the steps of the next section.

## 3. Add a new module

1. Pick the identities: `moduleId`, `implementationId`, the owner path.
2. Write the port type in `contracts/` when the module provides a new capability,
   and the descriptor in `composition/<feature>.contracts.ts`.
3. Write the use case in `application/use-cases/<verb-noun>.ts`, with pure rules in
   `domain/`, typed with ports from `application/ports/`.
4. Write `<module>.declaration.ts`.
5. Write `<module>.module.ts`: map ports to use cases, `implement` the entry.
6. Write the `isolate` test.
7. Add one line to `<feature>.group.ts`.
8. Add one pin to the oracle part, and one row when a slot is not completed.
9. Run typecheck, lint, the layout checks, then `smoke`, `checkWiring` and `checkNamespaces`.

The example is `orders` `checkout`. Its use case and the ports it needs:

<!-- module-authoring-example: project -->

```ts
// src/features/orders/application/ports/clock.ts
export type ClockForCheckout = { readonly now: () => number };
```

```ts
// src/features/orders/application/ports/discounts.ts
export type DiscountsForCheckout = { readonly priceFor: (orderId: string, cents: number) => number };
```

```ts
// src/features/orders/application/use-cases/checkout-order.ts
import type { ClockForCheckout } from "../ports/clock.js";
import type { DiscountsForCheckout } from "../ports/discounts.js";

export type CheckoutOrderDeps = { readonly discounts: DiscountsForCheckout; readonly clock: ClockForCheckout };
export type CheckoutOrderInput = { readonly orderId: string; readonly cents: number };

export function checkoutOrder(deps: CheckoutOrderDeps, input: CheckoutOrderInput) {
  return { total: deps.discounts.priceFor(input.orderId, input.cents), at: deps.clock.now() };
}
```

```ts
// src/features/orders/contracts/orders.ts
export type Receipt = { readonly total: number; readonly at: number };
export type OrdersPort = { readonly checkout: (orderId: string, cents: number) => Receipt };
```

The declaration and the module (about 20 lines; the module file may hold only wiring):

<!-- module-authoring-example: project -->

```ts
// src/features/orders/composition/checkout.declaration.ts
import { declareModule } from "@get-modular/assembly";
import { required } from "@get-modular/core";
import { Clock } from "../../infra/composition/infra.contracts.js";
import { Discounts, Orders } from "./orders.contracts.js";

export const checkoutDeclaration = declareModule({
  moduleId: "acme/orders/checkout", implementationId: "acme/orders/checkout/default",
  owner: { authority: "acme", path: ["orders"] },
  provides: [Orders.provide()],
  slots: [Clock.slot("clock", required()), Discounts.slot("discounts", required())],
});
```

```ts
// src/features/orders/composition/checkout.module.ts
import { implement } from "@get-modular/assembly";
import { checkoutOrder } from "../application/use-cases/checkout-order.js";
import type { OrdersPort } from "../contracts/orders.js";
import { checkoutDeclaration } from "./checkout.declaration.js";
import type { OrdersCapabilities } from "./orders.contracts.js";

export const checkoutModule = implement<OrdersCapabilities>()(checkoutDeclaration, async (deps) => {
  const port: OrdersPort = {
    checkout: (orderId, cents) => checkoutOrder(deps, { orderId, cents }),
  };
  return { instance: port, capabilities: { "acme/orders/orders": port } };
});
```

Its `isolate` test builds the module exactly as production does and passes typed
fakes:

<!-- module-authoring-example: project -->

```ts
// tests/features/orders/checkout.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { isolate } from "@get-modular/conformance";
import { checkoutModule } from "../../../src/features/orders/composition/checkout.module.js";
import { createClockFake } from "../infra/testing.js";

test("checkout prices through discounts and stamps the time", async () => {
  // Fakes are typed values: the contract owner's fake and a plain object for a port.
  await using orders = await isolate(checkoutModule, {
    dependencies: { clock: createClockFake(42), discounts: { priceFor: (_orderId, cents) => cents - 1 } },
  });
  assert.deepEqual(orders.capabilities["acme/orders/orders"].checkout("o1", 100), { total: 99, at: 42 });
});
```

The group and the oracle part each gain a line:

```diff
 export const ordersGroup = group("orders", [
+  checkoutModule,
   discountsGroup,
   orderLinesModule,
 ]);
```

```diff
   providers: {
     "acme/orders/order-lines": "acme/orders/order-lines/memory",
+    "acme/orders/orders": "acme/orders/checkout/default",
   },
```

Checklist: identities; port; use case; declaration; module; `isolate` test; group
line; oracle pin; `checkNamespaces`; `smoke`.

## 4. Declarations

A declaration file imports only `declareModule`, the cardinality helpers and
contract descriptors, and holds only the declaration. It stays inert (no side
effects), so a selected declaration can be admitted without loading its
implementation ([ADR-0029](../decisions/0029-admit-an-optional-lifecycle-kernel-candidate.md))
and a later plugin manifest can be generated from these files.

One provide and several provides are both fine; each provided capability gets one
pin in the oracle. Two implementations of one contract have distinct
`implementationId`s. In one root they also need distinct `moduleId`s (Core rejects a profile that selects
one `moduleId` twice with `profile.duplicate-selection`); two roots that install one each may share the
`moduleId`. A `bindings` row in the root chooses between them for each
consumer (section 12), or two roots install one each. Both implementations pass the
contract owner's suite (section 11). The example declares a postgres store and a
memory store:

<!-- module-authoring-example: bind -->

```ts
// src/features/reports/composition/store-postgres.declaration.ts
import { declareModule } from "@get-modular/assembly";
import { Store } from "./reports.contracts.js";

// Two implementations of one contract: one implementationId each, the same capability.
export const storePostgresDeclaration = declareModule({
  moduleId: "acme/reports/store-postgres", implementationId: "acme/reports/store-postgres/default",
  owner: { authority: "acme", path: ["reports"] },
  provides: [Store.provide()], slots: [],
});
```

```ts
// src/features/reports/composition/store-memory.declaration.ts
import { declareModule } from "@get-modular/assembly";
import { Store } from "./reports.contracts.js";

// Two implementations of one contract: one implementationId each, the same capability.
export const storeMemoryDeclaration = declareModule({
  moduleId: "acme/reports/store-memory", implementationId: "acme/reports/store-memory/default",
  owner: { authority: "acme", path: ["reports"] },
  provides: [Store.provide()], slots: [],
});
```

An input is a declaration without slots, in its own file; its entry lives in
`<feature>.inputs.ts` (section 14):

<!-- module-authoring-example: inputs -->

```ts
// src/features/sessions/composition/session-id.declaration.ts
import { declareModule } from "@get-modular/assembly";
import { SessionId } from "./sessions.contracts.js";

// An input declares no slots and provides one capability; each run supplies its value.
export const sessionIdDeclaration = declareModule({
  moduleId: "acme/sessions/session-id", implementationId: "acme/sessions/session-id/input",
  owner: { authority: "acme", path: ["sessions"] },
  provides: [SessionId.provide()], slots: [],
});
```

```ts
// src/features/sessions/composition/sessions.inputs.ts
import { input } from "@get-modular/assembly";
import { sessionIdDeclaration } from "./session-id.declaration.js";
import type { SessionsCapabilities } from "./sessions.contracts.js";

// Input entries are listed in the root's `inputs`, never in a group.
export const sessionIdInput = input<SessionsCapabilities>()(sessionIdDeclaration);
```

Variants from one spec may share a file when they differ only by values.

## 5. Cross-feature slots

Only through contracts. The declaration imports the other feature's
`<feature>.contracts.ts`; its complete descriptor union is imported through
`import type` and mapped in a separate `CapabilitiesOf` base; the use
case types `deps` with its own port in `application/ports/`, which the other
feature's port satisfies structurally, so application code never imports another
feature. Never import another feature's modules, groups, use cases or adapters.
The root lists both groups. Maps that disagree on a contract fail with TS2320,
including conflicts on keys unused by this feature's entries. Export a complete
`FeatureContracts` union alongside the feature interface: both list the same
imported sources and own descriptors, including unused and private-child
contracts. Keep each imported union in its own `CapabilitiesOf` base; mapping
one combined union can merge a collision instead of rejecting it. All source
interfaces retain their own checks. Generated code derives both lists from one
source list, and compiled parity tests check keys, values and revision tokens.
This is [ADR-0041](../decisions/0041-preserve-complete-feature-maps-with-descriptor-unions.md)'s
representation change, not permission to shrink a feature or team aggregate.
Custom maps with additional properties or map-level polymorphic `this` keep their
existing complete interface until separately proved compatible. No
feature cycles (the Feature Module Standard), and Core rejects cyclic modules.
A declaration imports only composition contracts; domain and application code never
do. Where a consumer's checker forbids importing another feature's `composition/`
(Agent Runtime until its checker adds the declared composition entrypoint), the
descriptor is Host-level.

Infra owns the clock; `orders` uses it. The descriptor and the feature map are
public to features that may see infra:

<!-- module-authoring-example: project -->

```ts
// src/features/infra/contracts/clock.ts
export type ClockPort = { readonly now: () => number };
```

```ts
// src/features/infra/composition/infra.contracts.ts
import { defineContract, type CapabilitiesOf } from "@get-modular/assembly";
import type { ClockPort } from "../contracts/clock.js";

export const Clock = defineContract<ClockPort>()({ id: "acme/infra/clock", revision: 1 });
export type InfraContracts = typeof Clock;
export interface InfraCapabilities extends CapabilitiesOf<InfraContracts> {}
```

Visible features and the paths of their descriptors from `orders` `discounts`:
`../../../composition/orders.contracts.js` for the parent (upward),
`../../../../infra/composition/infra.contracts.js` for an ancestor's sibling,
and from `orders`, `../features/discounts/composition/discounts.contracts.js` for
its own sub-feature (downward). A sibling of the feature itself is reached as
`../../<sibling>/composition/<sibling>.contracts.js`.

`orders` and `discounts` use each other, downward and upward. The parent's file
holds the descriptors, republishes `Discounts`, and includes the sub-feature's
complete contract union with `import type` in both its union and separate map
base. The sub-feature references only the parent's `OrderLines` descriptor with a
type-only import in its contracts file, so no load-time import cycle crosses the
features; its declaration imports the value. It does not import the parent's
complete contract union, which already includes the child and would create a
type alias cycle.

<!-- module-authoring-example: project -->

```ts
// src/features/orders/composition/orders.contracts.ts
import { defineContract, type CapabilitiesOf } from "@get-modular/assembly";
import type { InfraContracts } from "../../infra/composition/infra.contracts.js";
import type { DiscountsContracts } from "../features/discounts/composition/discounts.contracts.js";
import type { OrderLinesPort } from "../contracts/order-lines.js";
import type { OrdersPort } from "../contracts/orders.js";

// The parent republishes what code outside the feature may use from its private sub-feature.
export { Discounts } from "../features/discounts/composition/discounts.contracts.js";
export const OrderLines = defineContract<OrderLinesPort>()({ id: "acme/orders/order-lines", revision: 1 });
export const Orders = defineContract<OrdersPort>()({ id: "acme/orders/orders", revision: 1 });
export type OrdersContracts = DiscountsContracts | InfraContracts | typeof OrderLines | typeof Orders;
export interface OrdersCapabilities extends
  CapabilitiesOf<DiscountsContracts>,
  CapabilitiesOf<InfraContracts>,
  CapabilitiesOf<typeof OrderLines | typeof Orders> {}
```

```ts
// src/features/orders/features/discounts/composition/discounts.contracts.ts
import { defineContract, type CapabilitiesOf } from "@get-modular/assembly";
// Upward use of the parent's contract: a type-only reference, so no load-time cycle with the parent.
import type { OrderLines } from "../../../composition/orders.contracts.js";
import type { DiscountsPort } from "../contracts/discounts.js";

export const Discounts = defineContract<DiscountsPort>()({ id: "acme/orders/discounts/discounts", revision: 1 });
export type DiscountsContracts = typeof Discounts | typeof OrderLines;
export interface DiscountsCapabilities extends CapabilitiesOf<DiscountsContracts> {}
```

```ts
// src/features/orders/features/discounts/composition/pricing.declaration.ts
import { declareModule } from "@get-modular/assembly";
import { required } from "@get-modular/core";
import { OrderLines } from "../../../composition/orders.contracts.js";
import { Discounts } from "./discounts.contracts.js";

export const pricingDeclaration = declareModule({
  moduleId: "acme/orders/discounts/pricing", implementationId: "acme/orders/discounts/pricing/default",
  owner: { authority: "acme", path: ["orders", "discounts"] },
  provides: [Discounts.provide()], slots: [OrderLines.slot("lines", required())],
});
```

```ts
// src/features/orders/contracts/order-lines.ts
export type OrderLinesPort = { readonly count: (orderId: string) => number };
```

```ts
// src/features/orders/composition/order-lines.declaration.ts
import { declareModule } from "@get-modular/assembly";
import { OrderLines } from "./orders.contracts.js";

export const orderLinesDeclaration = declareModule({
  moduleId: "acme/orders/order-lines", implementationId: "acme/orders/order-lines/memory",
  owner: { authority: "acme", path: ["orders"] },
  provides: [OrderLines.provide()], slots: [],
});
```

```ts
// src/features/orders/composition/order-lines.module.ts
import { implement } from "@get-modular/assembly";
import type { OrderLinesPort } from "../contracts/order-lines.js";
import { orderLinesDeclaration } from "./order-lines.declaration.js";
import type { OrdersCapabilities } from "./orders.contracts.js";

export const orderLinesModule = implement<OrdersCapabilities>()(orderLinesDeclaration, async () => {
  const lines = new Map<string, number>();
  const port: OrderLinesPort = { count: (orderId) => lines.get(orderId) ?? 0 };
  return { instance: port, capabilities: { "acme/orders/order-lines": port } };
});
```

A sub-feature is private. Code outside its parent uses the parent's republication
(`export { Discounts } from '../features/discounts/composition/discounts.contracts.js'`),
one level at a time. Downward and lateral edges must stay acyclic, type-only
references included; an upward use never counts. No load-time import cycle may cross
features. `billing` uses `Discounts` through that republication:

<!-- module-authoring-example: project -->

```ts
// src/features/billing/contracts/invoices.ts
export type InvoicesPort = { readonly issue: (orderId: string, cents: number) => string };
```

```ts
// src/features/billing/composition/billing.contracts.ts
import { defineContract, type CapabilitiesOf } from "@get-modular/assembly";
// Billing sees Discounts only through the republication of its parent feature.
import type { OrdersContracts } from "../../orders/composition/orders.contracts.js";
import type { InvoicesPort } from "../contracts/invoices.js";

export const Invoices = defineContract<InvoicesPort>()({ id: "acme/billing/invoices", revision: 1 });
export type BillingContracts = OrdersContracts | typeof Invoices;
export interface BillingCapabilities extends
  CapabilitiesOf<OrdersContracts>,
  CapabilitiesOf<typeof Invoices> {}
```

```ts
// src/features/billing/composition/invoicing.declaration.ts
import { declareModule } from "@get-modular/assembly";
import { required } from "@get-modular/core";
import { Discounts } from "../../orders/composition/orders.contracts.js";
import { Invoices } from "./billing.contracts.js";

export const invoicingDeclaration = declareModule({
  moduleId: "acme/billing/invoicing", implementationId: "acme/billing/invoicing/default",
  owner: { authority: "acme", path: ["billing"] },
  provides: [Invoices.provide()], slots: [Discounts.slot("discounts", required())],
});
```

## 6. Ports as factory functions

The official form of a port is an object of arrow functions built by a factory
function: there is no `this`, members survive destructuring, closures hold state,
the own-property check passes, and function-typed properties are checked
contravariantly. `<module>.module.ts` builds the port from use cases
(`{ apply: (input) => applyDiscount(deps, input) }`); a member may stay inline only
as a one-expression forward without a branch.

<!-- module-authoring-example: project -->

```ts
// src/features/infra/adapters/outbound/system-clock.ts
import type { ClockPort } from "../../contracts/clock.js";

export function createSystemClock(): ClockPort {
  return { now: () => Date.now() };
}
```

```ts
// src/features/infra/composition/clock.declaration.ts
import { declareModule } from "@get-modular/assembly";
import { Clock } from "./infra.contracts.js";

export const clockDeclaration = declareModule({
  moduleId: "acme/infra/clock", implementationId: "acme/infra/clock/system",
  owner: { authority: "acme", path: ["infra"] },
  provides: [Clock.provide()], slots: [],
});
```

```ts
// src/features/infra/composition/clock.module.ts
import { implement } from "@get-modular/assembly";
import { createSystemClock } from "../adapters/outbound/system-clock.js";
import { clockDeclaration } from "./clock.declaration.js";
import type { InfraCapabilities } from "./infra.contracts.js";

export const clockModule = implement<InfraCapabilities>()(clockDeclaration, async () => {
  const clock = createSystemClock();
  return { instance: clock, capabilities: { "acme/infra/clock": clock } };
});
```

The contrast is a class with prototype methods:

```text
class SystemClock {
  now() { return Date.now(); }          // prototype method: `const { now } = clock` loses `this`,
}                                       // and smoke / isolate fail with conformance.ports.prototype-member
```

The check walks the prototype chain of each capability a module returns and fails
on a function or accessor that lives on a prototype. It does not see an
object-literal method that uses `this`, a method extracted unbound as a capability,
nested objects, own accessors on the capability itself, run inputs (your fakes) or a `Map` (a `Map` capability passes); a `Map`, `Date` or `Buffer` from another realm is reported. Those remain review rules.

## 7. Use cases and pure logic

A use case has the signature `(deps, input) => result`. `deps` is a narrow record of
port types and the module's own resources, never the whole dependency record or a
Get Modular type. It imports only its own `application/ports/` types, other files of
its own `application/` and its own `domain/`, and never `contracts/`, not even its
own feature's (Feature Module Standard v1: "Domain and application code MUST NOT
import public transport contracts"); the module file maps contract port types to the
use case's ports. One exported function per file, named `<verb-noun>`. Domain rules
are deterministic, with time, ids and randomness passed in; nothing in
`application/` or `domain/` imports Get Modular.

<!-- module-authoring-example: project -->

```ts
// src/features/orders/features/discounts/domain/discount-rules.ts
// Pure and deterministic: no clock, no randomness, no Get Modular.
export function discountPercent(lineCount: number): number {
  return lineCount >= 10 ? 10 : lineCount >= 5 ? 5 : 0;
}
```

```ts
// src/features/orders/features/discounts/application/ports/order-lines.ts
export type LinesForDiscounts = { readonly count: (orderId: string) => number };
```

```ts
// src/features/orders/features/discounts/application/use-cases/apply-discount.ts
import { discountPercent } from "../../domain/discount-rules.js";
import type { LinesForDiscounts } from "../ports/order-lines.js";

export type ApplyDiscountDeps = { readonly lines: LinesForDiscounts };
export type ApplyDiscountInput = { readonly orderId: string; readonly cents: number };

export function applyDiscount(deps: ApplyDiscountDeps, input: ApplyDiscountInput): number {
  const percent = discountPercent(deps.lines.count(input.orderId));
  return input.cents - Math.floor((input.cents * percent) / 100);
}
```

```ts
// src/features/orders/features/discounts/contracts/discounts.ts
export type DiscountsPort = { readonly priceFor: (orderId: string, cents: number) => number };
```

```ts
// src/features/orders/features/discounts/composition/pricing.module.ts
import { implement } from "@get-modular/assembly";
import { applyDiscount } from "../application/use-cases/apply-discount.js";
import type { DiscountsPort } from "../contracts/discounts.js";
import type { DiscountsCapabilities } from "./discounts.contracts.js";
import { pricingDeclaration } from "./pricing.declaration.js";

export const pricingModule = implement<DiscountsCapabilities>()(pricingDeclaration, async (deps) => {
  const port: DiscountsPort = {
    priceFor: (orderId, cents) => applyDiscount(deps, { orderId, cents }),
  };
  return { instance: port, capabilities: { "acme/orders/discounts/discounts": port } };
});
```

Unit tests use plain object fakes and no Get Modular:

<!-- module-authoring-example: project -->

```ts
// tests/features/orders/features/discounts/apply-discount.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { applyDiscount } from "../../../../../src/features/orders/features/discounts/application/use-cases/apply-discount.js";

// A use case is a plain function: a plain fake, no Get Modular.
test("ten lines earn ten percent", () => {
  assert.equal(applyDiscount({ lines: { count: () => 10 } }, { orderId: "o1", cents: 1000 }), 900);
});
```

`billing` follows the same shape for its invoice use case:

<!-- module-authoring-example: project -->

```ts
// src/features/billing/application/ports/discounts.ts
export type DiscountsForInvoices = { readonly priceFor: (orderId: string, cents: number) => number };
```

```ts
// src/features/billing/application/use-cases/issue-invoice.ts
import type { DiscountsForInvoices } from "../ports/discounts.js";

export type IssueInvoiceDeps = { readonly discounts: DiscountsForInvoices };

export function issueInvoice(deps: IssueInvoiceDeps, input: { readonly orderId: string; readonly cents: number }): string {
  return `${input.orderId}:${String(deps.discounts.priceFor(input.orderId, input.cents))}`;
}
```

```ts
// src/features/billing/composition/invoicing.module.ts
import { implement } from "@get-modular/assembly";
import { issueInvoice } from "../application/use-cases/issue-invoice.js";
import type { InvoicesPort } from "../contracts/invoices.js";
import type { BillingCapabilities } from "./billing.contracts.js";
import { invoicingDeclaration } from "./invoicing.declaration.js";

export const invoicingModule = implement<BillingCapabilities>()(invoicingDeclaration, async (deps) => {
  const port: InvoicesPort = { issue: (orderId, cents) => issueInvoice(deps, { orderId, cents }) };
  return { instance: port, capabilities: { "acme/billing/invoices": port } };
});
```

## 8. When and how to split

Inside a module first: more use-case files. A port of more than about 7 members, or
members that change for different reasons, is split into modules only at a real
composition seam (a separately replaceable capability, own resources or own
lifecycle).

Then the feature. The split signals are about 12 modules in `composition/`, about 20
use cases, two aggregates with independent invariants or lifecycles, parts that
change for different reasons, and depth over 3; the numbers are consumer policy, and
the layout checks print a growth report.

Choose the recipe by the part, not by size. Tightly bound (it uses the feature's
contracts or shares its aggregate or lifecycle, and nobody outside the feature uses
it directly): recipe A. Independent (other features use it directly, or it changes
for its own reasons and needs nothing internal): recipe B. Past depth 3 prefer B.

Recipe A, extract a sub-feature:

1. Write the seam into the feature card.
2. Create `features/<feature>/features/<part>/` with its README card (`Parent: <feature>`).
3. Move the part's port types to `<part>/contracts/` and its descriptors to
   `<part>/composition/<part>.contracts.ts`, keeping every capability id and revision
   (ids name the semantic owner, not the directory).
4. Move the declaration, module, use-case, domain and adapter files, ids unchanged,
   and the tests to the mirrored test path.
5. Create `<part>.group.ts` and replace the moved lines in `<feature>.group.ts` with
   one `<part>` line; the root is unchanged.
6. Import the part's complete contract union with `import type`; include it in the
   parent's contract union and in its own separate `CapabilitiesOf` base.
7. Move the oracle pins to `<part>.wiring.ts` and add the part to the root test.
8. Code outside the feature that used a moved contract imports the feature's
   republication, which the feature adds to `<feature>.contracts.ts`.
9. Declare the sub-feature, its edges and any republication in the consumer's profile
   of the Feature Module Standard (Agent Runtime: profile, edges, decision; TEST: the
   configuration of the layout checks).

Recipe B, split into sibling features:

1. Write the seam into the feature card.
2. Create a sibling `<new>/` next to the feature (under `features/` at the top level,
   or in the parent's `features/` for a sub-feature) with its README card.
3. Move the contracts whose owner changes: port types to `<new>/contracts/` and
   descriptors to `<new>/composition/<new>.contracts.ts`, ids and revisions unchanged.
4. Move the declaration, module, use-case, domain, adapter and test files, ids unchanged.
5. Create `<new>.group.ts` and remove those lines from the old group.
6. Add one line to the root's `modules` (or to the parent's group for a sub-feature
   sibling) and one `extends` to the root map.
7. Move the oracle pins to `<new>.wiring.ts` and add the part to the root test.
8. Where the old feature still uses a moved capability, its declaration imports the
   new descriptor file (section 5), never the moved modules.
9. Register the new feature and its edge in the consumer's profile.

In both recipes the features outside change nothing but import paths, because they
depend on contracts; the plan's selections and rows stay the same, so `checkWiring`
passes with the same pins.

`orders` extracting `discounts` (A), before and after:

```text
before                                   after
orders/                                  orders/
  composition/                             composition/
    checkout.*  pricing.*                    checkout.*  orders.group.ts (lists discountsGroup)
    orders.group.ts                        features/discounts/
                                             composition/ pricing.*  discounts.group.ts
```

`orders` split into `orders` and `payment-intents` (B), before and after:

```text
before                                   after
features/orders/                         features/orders/
  composition/                             composition/
    checkout.* intents.*                     checkout.*  orders.group.ts
                                         features/payment-intents/
                                           composition/ intents.*  payment-intents.group.ts
```

## 9. Resources

Subscriptions use the receiving module's scope and bind to its signal. Prefer
`watch` or `load` for observed state. Acquire an external subscription inside
`resources.setup`, including when `subscribe` returns synchronously: it can call
user code before returning. See [module communication](#21-module-communication)
and [CMS resource rule 5](../architecture/common-assembly.md#module-resource-scopes).

A module owns something to release when it acquires it: a connection, a timer, a
subscription. It receives `resources` by passing `scoped` as the adapter of
`implement`; Assembly names the module scope by its implementation id. Acquire with
`resources.setup` (asynchronous acquisition and its cleanup) or hand a value you
already hold to `resources.use`; name every entry; never close a borrowed
dependency; give a child scope only ports whose setup completed; register the
disposer of a subscription in your own scope; running work is not a resource (drain
it before closing, or make each operation a `child()`). The thirteen rules are the
[CMS module author rules](../architecture/common-assembly.md#module-resource-scopes).

For the admitted Promise adapter contract in [ADR-0047](../decisions/0047-validate-declared-resource-scope-before-promise-construction.md),
keep the raw factory and `scoped` adapter separate. Preserve the inferred scope
requirement through groups and prepared values. The Host supplies an authentic
run scope; a missing or invalid scope rejects before any selected factory. This
preflight does not replace the authentication at acquisition or give the module
cleanup authority over borrowed dependencies.

If `resources` is missing from the context, TypeScript reports TS2339 "Property
'resources' does not exist on type 'FactoryContext'": the adapter is missing.

A module that opens a client and acquires a subscription with `resources.setup`:

<!-- module-authoring-example: resources -->

```ts
// src/features/infra/contracts/events.ts
// A live, synchronous notification source. No replay, async work or durable delivery.
// If subscribe throws, the provider rolls back its own partial subscription.
export type EventsPort = { readonly subscribe: (listener: (orderId: string) => undefined) => () => void };
```

```ts
// src/features/infra/composition/infra.contracts.ts
import { defineContract, type CapabilitiesOf } from "@get-modular/assembly";
import type { EventsPort } from "../contracts/events.js";

export const Events = defineContract<EventsPort>()({ id: "acme/infra/events", revision: 1 });
export type InfraContracts = typeof Events;
export interface InfraCapabilities extends CapabilitiesOf<InfraContracts> {}
```

```ts
// src/features/orders/contracts/order-store.ts
export type OrderStorePort = { readonly find: (orderId: string) => Promise<string | undefined> };
```

```ts
// src/features/orders/composition/orders.contracts.ts
import { defineContract, type CapabilitiesOf } from "@get-modular/assembly";
import type { InfraContracts } from "../../infra/composition/infra.contracts.js";
import type { OrderStorePort } from "../contracts/order-store.js";

export const OrderStore = defineContract<OrderStorePort>()({ id: "acme/orders/order-store", revision: 1 });
export type OrdersContracts = InfraContracts | typeof OrderStore;
export interface OrdersCapabilities extends
  CapabilitiesOf<InfraContracts>,
  CapabilitiesOf<typeof OrderStore> {}
```

```ts
// src/features/orders/composition/order-store.declaration.ts
import { declareModule } from "@get-modular/assembly";
import { required } from "@get-modular/core";
import { Events } from "../../infra/composition/infra.contracts.js";
import { OrderStore } from "./orders.contracts.js";

export const orderStoreDeclaration = declareModule({
  moduleId: "acme/orders/order-store", implementationId: "acme/orders/order-store/postgres",
  owner: { authority: "acme", path: ["orders"] },
  provides: [OrderStore.provide()], slots: [Events.slot("events", required())],
});
```

```ts
// src/features/orders/composition/order-store.module.ts
import { implement } from "@get-modular/assembly";
import { scoped } from "@get-modular/resources";
import { PgOrders } from "../adapters/outbound/pg-orders.js";
import type { OrderStorePort } from "../contracts/order-store.js";
import type { OrdersCapabilities } from "./orders.contracts.js";
import { orderStoreDeclaration } from "./order-store.declaration.js";

// `scoped` gives the factory `resources`; Assembly names the scope by the implementation id.
export const orderStoreModule = implement<OrdersCapabilities>()(orderStoreDeclaration,
  async (deps, { resources }) => {
    // The client is created inside `setup`, so a cancelled run stops it and cleanup closes it.
    const pg = await resources.setup({
      name: "pg",
      setup: ({ signal }) => PgOrders.create("postgres://orders", signal),
      cleanup: (client) => client.close(),
    });
    // Reserve acquisition custody before subscribe can call user code or start scope closure.
    await resources.setup({
      name: "events",
      setup: ({ signal }) => {
        signal.throwIfAborted();
        return deps.events.subscribe((orderId) => {
          if (!signal.aborted) pg.forget(orderId);
        });
      },
      cleanup: (unsubscribe) => unsubscribe(),
    });
    // Never pass the client as the port: expose only the port members so `close` stays with the owner.
    const port: OrderStorePort = { find: pg.find };
    return { instance: port, capabilities: { "acme/orders/order-store": port } };
  }, scoped);
```

`setup` retains the returned disposer even if subscription acquisition starts
closing the scope. An already-held disposable can still be transferred with
`use`; if that registration throws, its caller still owns the value. Do not
acquire inline inside `use`, where a reentrant close can leave the new resource
unregistered.

The signal check suppresses new listener effects as soon as cancellation is
requested. It does not itself detach the source; registered cleanup does that.
If unsubscribe fails while the subscription remains attached, the scope reports
cleanup debt and the Host can retry. A provider that attaches and then throws
before returning a disposer must undo its own partial acquisition: no scope can
release a handle it never received.

This listener is synchronous. Its `undefined` return type rejects an `async`
function at the typed boundary, but cannot prevent code from starting detached
work. The source owns its listener-error and reentrant-delivery policy; this
example does not add error isolation or a queue. If a handler starts asynchronous
work, its owner must separately stop admission and await physical completion
before releasing dependencies. Unsubscribe and abort are not that completion.

## 10. A stateful adapter as a class

A class is allowed for state with identity, an SDK or client wrapper, or a test fake
that tests inspect. It lives in `adapters/outbound/`, with arrow-function fields,
`#private` state, a private constructor and `static async create` for async setup.
Never pass the instance as the port: build a port object with only the port members,
so `close` stays with the owner. Wrap a legacy class adapter or a third-party client
the same way: construct it inside `resources.setup` and expose arrow functions.

<!-- module-authoring-example: resources -->

```ts
// src/features/orders/adapters/outbound/pg-orders.ts
// A stateful client wrapper is the one place a class is allowed: arrow-function fields, #private state,
// a private constructor and `static async create` for the async setup.
export class PgOrders {
  readonly #rows = new Map<string, string>();
  #closed = false;

  private constructor(readonly url: string) {}

  static async create(url: string, signal: AbortSignal): Promise<PgOrders> {
    signal.throwIfAborted();
    return new PgOrders(url); // a real client connects here
  }

  readonly find = async (orderId: string): Promise<string | undefined> => {
    return this.#closed ? undefined : this.#rows.get(orderId);
  };

  readonly forget = (orderId: string): void => {
    this.#rows.delete(orderId);
  };

  readonly close = async (): Promise<void> => {
    this.#closed = true;
  };
}
```

The module of section 9 creates `PgOrders` inside `resources.setup` and builds the
port from its fields. The check of section 6 would fail the module if it returned
the `PgOrders` instance with prototype methods as the capability.

## 11. Fakes and contract suites

The contract owner keeps one fake, one suite and, when others need it, a fake
module, in the feature test root's `testing.ts`; production never imports it. Fakes
are factory functions, or classes with arrow fields when tests inspect state, typed
by the port with no `any` or cast. `runContractSuite` runs the suite against the fake
and every implementation once two exist. Replacing an implementation means passing
the suite and changing one group line and one pin. Inside a `node:test` test, pass
`(name, body) => t.test(name, body)` as the registrar.

<!-- module-authoring-example: project -->

```ts
// tests/features/infra/testing.ts
import { contractSuite } from "@get-modular/conformance";
import assert from "node:assert/strict";
import type { ClockPort } from "../../../src/features/infra/contracts/clock.js";
import { Clock } from "../../../src/features/infra/composition/infra.contracts.js";

// The contract owner keeps one fake and one suite; production code never imports this file.
export function createClockFake(start: number): ClockPort & { advance: (ms: number) => void } {
  let now = start;
  return { now: () => now, advance: (ms) => { now += ms; } };
}

export const clockSuite = contractSuite(Clock, {
  "never goes backwards": async (clock) => {
    const first = clock.now();
    assert.ok(clock.now() >= first);
  },
});
```

```ts
// tests/features/infra/clock.test.ts
import { test } from "node:test";
import { runContractSuite } from "@get-modular/conformance";
import { createSystemClock } from "../../../src/features/infra/adapters/outbound/system-clock.js";
import { clockDeclaration } from "../../../src/features/infra/composition/clock.declaration.js";
import { clockSuite, createClockFake } from "./testing.js";

// Every implementation, the fake included, passes the owner's suite.
runContractSuite(clockSuite, { name: "system", declaration: clockDeclaration, create: async () => createSystemClock() }, test);
runContractSuite(clockSuite, { name: "fake", declaration: clockDeclaration, create: async () => createClockFake(1) }, test);
```

## 12. Optional, many and several providers: explicit bindings

Completion fills only `required` slots that have exactly one candidate. An
`optional` slot needs a row (`[]` or one provider); a `many` slot an ordered row;
two providers of one capability need a row for every consumer. The rows live in the
root's `prepare({ bindings })` and the same rows in the oracle part's `rows`.
Group-level bindings do not exist.

The root has two stores, no audit and two ordered filters:

<!-- module-authoring-example: bind -->

```ts
// src/features/reports/contracts/reports.ts
export type ReportsPort = { readonly render: (text: string) => Promise<string> };
export type StorePort = { readonly save: (text: string) => Promise<void> };
export type AuditPort = { readonly record: (line: string) => void };
export type FilterPort = { readonly apply: (text: string) => string };
```

```ts
// src/features/reports/composition/reports.contracts.ts
import { defineContract, type CapabilitiesOf } from "@get-modular/assembly";
import type { AuditPort, FilterPort, ReportsPort, StorePort } from "../contracts/reports.js";

export const Reports = defineContract<ReportsPort>()({ id: "acme/reports/reports", revision: 1 });
export const Store = defineContract<StorePort>()({ id: "acme/reports/store", revision: 1 });
export const Audit = defineContract<AuditPort>()({ id: "acme/reports/audit", revision: 1 });
export const Filter = defineContract<FilterPort>()({ id: "acme/reports/filter", revision: 1 });
export type ReportsContracts = typeof Audit | typeof Filter | typeof Reports | typeof Store;
export interface ReportsCapabilities extends CapabilitiesOf<ReportsContracts> {}
```

```ts
// src/features/reports/composition/render.declaration.ts
import { declareModule } from "@get-modular/assembly";
import { many, optional, required } from "@get-modular/core";
import { Audit, Filter, Reports, Store } from "./reports.contracts.js";

// `required` is filled by completion when one module provides it; `optional` and `many` always need a row.
export const renderDeclaration = declareModule({
  moduleId: "acme/reports/render", implementationId: "acme/reports/render/default",
  owner: { authority: "acme", path: ["reports"] },
  provides: [Reports.provide()],
  slots: [Store.slot("store", required()), Audit.slot("audit", optional()), Filter.slot("filters", many({ min: 0, max: 8 }))],
});
```

```ts
// src/features/reports/composition/render.module.ts
import { implement } from "@get-modular/assembly";
import type { ReportsPort } from "../contracts/reports.js";
import { renderDeclaration } from "./render.declaration.js";
import type { ReportsCapabilities } from "./reports.contracts.js";

export const renderModule = implement<ReportsCapabilities>()(renderDeclaration, async (deps) => {
  const port: ReportsPort = {
    render: async (text) => {
      const out = deps.filters.reduce((value, filter) => filter.apply(value), text);
      deps.audit?.record(out);
      await deps.store.save(out);
      return out;
    },
  };
  return { instance: port, capabilities: { "acme/reports/reports": port } };
});
```

```ts
// src/features/reports/composition/store-postgres.module.ts
import { implement } from "@get-modular/assembly";
import type { StorePort } from "../contracts/reports.js";
import type { ReportsCapabilities } from "./reports.contracts.js";
import { storePostgresDeclaration } from "./store-postgres.declaration.js";

export const storePostgresModule = implement<ReportsCapabilities>()(storePostgresDeclaration, async () => {
  const port: StorePort = { save: async () => undefined };
  return { instance: port, capabilities: { "acme/reports/store": port } };
});
```

```ts
// src/features/reports/composition/store-memory.module.ts
import { implement } from "@get-modular/assembly";
import type { StorePort } from "../contracts/reports.js";
import type { ReportsCapabilities } from "./reports.contracts.js";
import { storeMemoryDeclaration } from "./store-memory.declaration.js";

export const storeMemoryModule = implement<ReportsCapabilities>()(storeMemoryDeclaration, async () => {
  const port: StorePort = { save: async () => undefined };
  return { instance: port, capabilities: { "acme/reports/store": port } };
});
```

```ts
// src/features/reports/composition/filter-trim.declaration.ts
import { declareModule } from "@get-modular/assembly";
import { Filter } from "./reports.contracts.js";

export const filterTrimDeclaration = declareModule({
  moduleId: "acme/reports/filter-trim", implementationId: "acme/reports/filter-trim/default",
  owner: { authority: "acme", path: ["reports"] },
  provides: [Filter.provide()], slots: [],
});
```

```ts
// src/features/reports/composition/filter-trim.module.ts
import { implement } from "@get-modular/assembly";
import type { FilterPort } from "../contracts/reports.js";
import { filterTrimDeclaration } from "./filter-trim.declaration.js";
import type { ReportsCapabilities } from "./reports.contracts.js";

export const filterTrimModule = implement<ReportsCapabilities>()(filterTrimDeclaration, async () => {
  const port: FilterPort = { apply: (text) => text.trim() };
  return { instance: port, capabilities: { "acme/reports/filter": port } };
});
```

```ts
// src/features/reports/composition/filter-upper.declaration.ts
import { declareModule } from "@get-modular/assembly";
import { Filter } from "./reports.contracts.js";

export const filterUpperDeclaration = declareModule({
  moduleId: "acme/reports/filter-upper", implementationId: "acme/reports/filter-upper/default",
  owner: { authority: "acme", path: ["reports"] },
  provides: [Filter.provide()], slots: [],
});
```

```ts
// src/features/reports/composition/filter-upper.module.ts
import { implement } from "@get-modular/assembly";
import type { FilterPort } from "../contracts/reports.js";
import { filterUpperDeclaration } from "./filter-upper.declaration.js";
import type { ReportsCapabilities } from "./reports.contracts.js";

export const filterUpperModule = implement<ReportsCapabilities>()(filterUpperDeclaration, async () => {
  const port: FilterPort = { apply: (text) => text.toUpperCase() };
  return { instance: port, capabilities: { "acme/reports/filter": port } };
});
```

```ts
// src/features/reports/composition/reports.group.ts
import { group } from "@get-modular/assembly";
import { filterTrimModule } from "./filter-trim.module.js";
import { filterUpperModule } from "./filter-upper.module.js";
import { renderModule } from "./render.module.js";
import { storeMemoryModule } from "./store-memory.module.js";
import { storePostgresModule } from "./store-postgres.module.js";

export const reportsGroup = group("reports", [
  filterTrimModule,
  filterUpperModule,
  renderModule,
  storeMemoryModule,
  storePostgresModule,
]);
```

```ts
// src/composition/reports.root.ts
import type { Assembly } from "@get-modular/assembly";
import { renderDeclaration } from "../features/reports/composition/render.declaration.js";
import { renderModule } from "../features/reports/composition/render.module.js";
import type { ReportsCapabilities } from "../features/reports/composition/reports.contracts.js";
import { reportsGroup } from "../features/reports/composition/reports.group.js";

export const reportsModules = [reportsGroup] as const;

// Two stores are installed, so the `store` slot has two candidates and needs a row. `audit` is absent in
// this composition: its row is the empty list. `filters` is ordered. Rows live in the root, never in a group.
export function composeReports(api: Assembly<ReportsCapabilities>) {
  return api.prepare({
    profileId: "acme/reports",
    modules: reportsModules,
    bindings: [
      { consumerImplementationId: renderDeclaration.implementationId, slotId: "audit", providerImplementationIds: [] },
      { consumerImplementationId: renderDeclaration.implementationId, slotId: "filters",
        providerImplementationIds: ["acme/reports/filter-trim/default", "acme/reports/filter-upper/default"] },
      { consumerImplementationId: renderDeclaration.implementationId, slotId: "store",
        providerImplementationIds: ["acme/reports/store-postgres/default"] },
    ],
    roots: { reports: renderModule },
  });
}
```

The matching oracle rows, written from the decision, not copied from the plan:

<!-- module-authoring-example: bind -->

```ts
// tests/features/reports/reports.wiring.ts
import type { WiringOracle } from "@get-modular/conformance";

// Written from the decision. The same three rows as the root, because completion produces none of them;
// the pinned providers list both stores, and the rows choose between them.
export const reportsWiring: WiringOracle = {
  providers: {
    "acme/reports/filter": ["acme/reports/filter-trim/default", "acme/reports/filter-upper/default"],
    "acme/reports/reports": "acme/reports/render/default",
    "acme/reports/store": ["acme/reports/store-memory/default", "acme/reports/store-postgres/default"],
  },
  rows: [
    { consumer: "acme/reports/render/default", slot: "audit", providers: [] },
    { consumer: "acme/reports/render/default", slot: "filters",
      providers: ["acme/reports/filter-trim/default", "acme/reports/filter-upper/default"] },
    { consumer: "acme/reports/render/default", slot: "store", providers: ["acme/reports/store-postgres/default"] },
  ],
};
```

```ts
// tests/module/reports.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { assemblyFor, entriesOf } from "@get-modular/assembly";
import { checkWiring, type WiringOracle } from "@get-modular/conformance";
import { composeReports, reportsModules } from "../../src/composition/reports.root.js";
import type { ReportsCapabilities } from "../../src/features/reports/composition/reports.contracts.js";
import { reportsWiring } from "../features/reports/reports.wiring.js";

const rootWiring: WiringOracle = { providers: {}, roots: ["acme/reports/render/default"] };

test("the rows match the oracle", async () => {
  const preparation = await composeReports(assemblyFor<ReportsCapabilities>());
  assert.equal(preparation.status, "prepared");
  if (preparation.status !== "prepared") { return; }
  const declarations = entriesOf(reportsModules).map((entry) => entry.declaration);
  checkWiring(preparation.composition, [reportsWiring, rootWiring], { declarations });
});
```

## 13. Groups and the root

One line per module in `<feature>.group.ts`, sorted, one member per line, never in
the root and never behind a condition. Host-level modules that several roots share go in a
Host-level group, `src/composition/<name>.group.ts`; a Host-level module of one root is
listed directly in that root. A parent's group also lists the groups of its
direct sub-features, so the group tree mirrors the feature tree and `groupPath`
reads like the feature path. A new top-level feature adds one line to the root
`modules`, one `extends` to the root map and one oracle part; a new sub-feature adds
one line to its parent's group. When a merge conflicts in a group, keep both lines.
The layout checks catch a module missing from its group and a sub-feature group
outside its parent's group.

<!-- module-authoring-example: project -->

```ts
// src/features/orders/features/discounts/composition/discounts.group.ts
import { group } from "@get-modular/assembly";
import { pricingModule } from "./pricing.module.js";

export const discountsGroup = group("discounts", [
  pricingModule,
]);
```

```ts
// src/features/orders/composition/orders.group.ts
import { group } from "@get-modular/assembly";
import { discountsGroup } from "../features/discounts/composition/discounts.group.js";
import { checkoutModule } from "./checkout.module.js";
import { orderLinesModule } from "./order-lines.module.js";

// The group tree mirrors the feature tree: the parent lists its own modules and its sub-features' groups.
export const ordersGroup = group("orders", [
  checkoutModule,
  discountsGroup,
  orderLinesModule,
]);
```

```ts
// src/features/infra/composition/infra.group.ts
import { group } from "@get-modular/assembly";
import { clockModule } from "./clock.module.js";

export const infraGroup = group("infra", [
  clockModule,
]);
```

```ts
// src/features/billing/composition/billing.group.ts
import { group } from "@get-modular/assembly";
import { invoicingModule } from "./invoicing.module.js";

export const billingGroup = group("billing", [
  invoicingModule,
]);
```

The root diff for a new feature:

```diff
 export const acmeModules = [
   billingGroup,
   infraGroup,
   ordersGroup,
+  shippingGroup,
 ] as const;
```

## 14. Host values, inputs and variants

Per-run data and parent ports are inputs: `input<C>()(declaration)` and
`run({ inputs })`. Host-level singletons and adapters are captured by entries created
in a composition-adapter function whose list never depends on them. A variant is a
separate root with its own `profileId`, `smoke` and oracle; there is no `if` in a
module list.

<!-- module-authoring-example: inputs -->

```ts
// src/features/sessions/contracts/sessions.ts
export type SessionInfo = { readonly id: string };
export type TransportPort = { readonly send: (sessionId: string, text: string) => Promise<void> };
export type ChatPort = { readonly say: (text: string) => Promise<void> };
```

```ts
// src/features/sessions/composition/sessions.contracts.ts
import { defineContract, type CapabilitiesOf } from "@get-modular/assembly";
import type { ChatPort, SessionInfo, TransportPort } from "../contracts/sessions.js";

export const SessionId = defineContract<SessionInfo>()({ id: "acme/sessions/session-id", revision: 1 });
export const Transport = defineContract<TransportPort>()({ id: "acme/sessions/transport", revision: 1 });
export const Chat = defineContract<ChatPort>()({ id: "acme/sessions/chat", revision: 1 });
export type SessionsContracts = typeof Chat | typeof SessionId | typeof Transport;
export interface SessionsCapabilities extends CapabilitiesOf<SessionsContracts> {}
```

```ts
// src/features/sessions/composition/transport.declaration.ts
import { declareModule } from "@get-modular/assembly";
import { Transport } from "./sessions.contracts.js";

export const transportDeclaration = declareModule({
  moduleId: "acme/sessions/transport", implementationId: "acme/sessions/transport/host",
  owner: { authority: "acme", path: ["sessions"] },
  provides: [Transport.provide()], slots: [],
});
```

```ts
// src/features/sessions/composition/transport.module.ts
import { implement } from "@get-modular/assembly";
import type { TransportPort } from "../contracts/sessions.js";
import type { SessionsCapabilities } from "./sessions.contracts.js";
import { transportDeclaration } from "./transport.declaration.js";

// A Host-level singleton is captured by a function of the composition adapter that creates the entry.
export function createTransportModule(transport: TransportPort) {
  return implement<SessionsCapabilities>()(transportDeclaration, async () => ({
    instance: transport, capabilities: { "acme/sessions/transport": transport },
  }));
}
```

```ts
// src/features/sessions/composition/chat.declaration.ts
import { declareModule } from "@get-modular/assembly";
import { required } from "@get-modular/core";
import { Chat, SessionId, Transport } from "./sessions.contracts.js";

export const chatDeclaration = declareModule({
  moduleId: "acme/sessions/chat", implementationId: "acme/sessions/chat/default",
  owner: { authority: "acme", path: ["sessions"] },
  provides: [Chat.provide()],
  slots: [SessionId.slot("session", required()), Transport.slot("transport", required())],
});
```

```ts
// src/features/sessions/composition/chat.module.ts
import { implement } from "@get-modular/assembly";
import type { ChatPort } from "../contracts/sessions.js";
import { chatDeclaration } from "./chat.declaration.js";
import type { SessionsCapabilities } from "./sessions.contracts.js";

export const chatModule = implement<SessionsCapabilities>()(chatDeclaration, async (deps) => {
  const port: ChatPort = { say: (text) => deps.transport.send(deps.session.id, text) };
  return { instance: port, capabilities: { "acme/sessions/chat": port } };
});
```

```ts
// src/features/sessions/composition/sessions.group.ts
import { group } from "@get-modular/assembly";
import type { TransportPort } from "../contracts/sessions.js";
import { chatModule } from "./chat.module.js";
import { createTransportModule } from "./transport.module.js";

// The list never depends on the adapters; only an entry captures one.
export function createSessionsGroup(adapters: { readonly transport: TransportPort }) {
  return group("sessions", [
    chatModule,
    createTransportModule(adapters.transport),
  ]);
}
```

```ts
// src/composition/sessions.root.ts
import type { Assembly } from "@get-modular/assembly";
import { chatModule } from "../features/sessions/composition/chat.module.js";
import type { SessionsCapabilities } from "../features/sessions/composition/sessions.contracts.js";
import { createSessionsGroup } from "../features/sessions/composition/sessions.group.js";
import { sessionIdInput } from "../features/sessions/composition/sessions.inputs.js";
import type { TransportPort } from "../features/sessions/contracts/sessions.js";

// The template root is a function of Assembly, so `smoke` can pass its own api. A variant would be
// a second root with its own profileId, never an `if` in the list.
export function createSessionsRoot(adapters: { readonly transport: TransportPort }) {
  return (api: Assembly<SessionsCapabilities>) => api.prepare({
    profileId: "acme/sessions",
    modules: [createSessionsGroup(adapters)] as const,
    roots: { chat: chatModule },
    inputs: { session: sessionIdInput },
  });
}
```

```ts
// src/composition/open-session.ts
import { assemblyFor } from "@get-modular/assembly";
import type { Resources } from "@get-modular/resources";
import { createSessionsRoot } from "./sessions.root.js";
import type { SessionsCapabilities } from "../features/sessions/composition/sessions.contracts.js";
import type { TransportPort } from "../features/sessions/contracts/sessions.js";

// Prepared once; each session is one run with its own scope and its own input.
export async function createSessions(transport: TransportPort) {
  const preparation = await createSessionsRoot({ transport })(assemblyFor<SessionsCapabilities>());
  if (preparation.status === "failed") { throw new Error(preparation.error.code); }
  const { prepared } = preparation;
  // `sessions` is host.child({ name: "sessions", order: "concurrent" }).
  return async function openSession(sessions: Resources, id: string, signal: AbortSignal) {
    const instance = sessions.child({ name: "session:" + id }); // reserved before the first await
    const outcome = await prepared.run({
      signal, scope: instance.resources, inputs: { session: { "acme/sessions/session-id": { id } } },
    });
    if (outcome.status !== "succeeded") {
      await instance.control.close();
      throw new Error(outcome.status);
    }
    return { chat: outcome.roots.chat, lifetime: instance.control };
  };
}
```

## 15. Reading errors

Identify errors by `code`, never by class or message.

| Error | Meaning and fix |
| --- | --- |
| `assembly.prepare.unresolved-binding` | `error.cause` lists each slot with `consumerImplementationId`, `slotId`, `capabilityId`, `cardinality`, `groupPath` and `candidates`. Zero candidates: add the providing feature's group to the root or write the provider. Several: keep one or add rows. `optional` or `many`: add the row. |
| `assembly.prepare.limit` | A preparation limit was exceeded; no partial slot list is returned. Dense ambiguous profiles can exceed the diagnostic candidate allocation ceiling: add explicit binding rows. |
| `assembly.prepare.duplicate-module` | An entry reached twice or two entries with one implementation id; `cause` lists every path. |
| `assembly.bind.*` | Thrown at import by `implement`, `input` or `group` (`invalid-declaration`, `limit`, `invalid-factory`, `invalid-group`). |
| `assembly.prepare.roots` | A root is not reached through `modules`. |
| `assembly.prepare.core-rejected` | Core rejected the plan, for example a revision mismatch between provider and consumer. |
| `conformance.ports.prototype-member` | A returned capability has a method on a prototype (section 6). |
| `conformance.wiring.mismatch` | The plan differs from the oracle; `details.differences` lists each rule. |
| `conformance.layout.violation` | A layout rule broke; `details.violations` lists the files. |
| TS2339 on `resources` | `scoped` is missing (section 9). |
| TS2320 | Two feature maps disagree on one contract (section 5). |
| "capabilities missing from the preparing map" | The root map lacks a capability an entry uses: add the feature's map to `extends`. |
| an annotated list rejected | `modules` must be a tuple; drop the annotation or use `as const`. |

A printed `unresolved-binding` cause and its fix:

```text
consumerImplementationId: acme/reports/render/default
slotId: store   capabilityId: acme/reports/store   cardinality: required
groupPath: ["reports"]   candidates: [store-memory/default, store-postgres/default]
fix: add a bindings row for store, and the same row to the oracle part
```

`describeWiring(composition)` prints the plan for debugging only: roots and
selections, then one `consumer.slot <- providers [capability rN]` row per line. Never
copy it into the oracle.

## 16. Change a contract in place; upgrades with codemods

Raise `revision` on every change of a value type and update the provider, the
consumers, the fake and the suite in one change; Core rejects a mismatch. Never start
a `/v2` id. Packages that carry the contract release a minor while 0.x.

```diff
-export const Clock = defineContract<ClockPort>()({ id: "acme/infra/clock", revision: 1 });
+export const Clock = defineContract<ClockPort>()({ id: "acme/infra/clock", revision: 2 });
```

To upgrade Get Modular, run the codemod on a clean Git tree, then the "By hand" list
of the changeset, then typecheck and the smoke and oracle tests:

```text
pnpm --dir <get-modular checkout> codemod 0.4-0.5 . --dry     # lists the edits
pnpm --dir <get-modular checkout> codemod 0.4-0.5 . --write   # applies them
```

The `0.4-0.5` codemod rewrites the call shapes (`bindFactory` to `implement`,
`factories` to `modules`, `isolate(api, ...)` to `isolate(entry, ...)`) and prints
what it cannot change under "fix by hand". It does not move files into the layout of
this guide; that move is by hand.

## 17. Tests

Use-case and domain unit tests use plain fakes and no Get Modular. `isolate` tests
one module with `await using`. One suite per contract. Per root: `smoke`,
`checkWiring` over the feature parts, and `checkNamespaces`. `smoke` proves
construction and cleanup, not wiring; the oracle states the wiring decisions. A
feature's tests import only its own code, the public surfaces and `testing.ts` of
features it may see, and Get Modular. A sub-feature's tests live at the mirrored path
(`tests/features/orders/features/discounts/`). No sleeps; close every scope.

Oracle parts, one per feature, at the feature's mirrored path. Roots are the root's decision, so they live in the root test's own part, never in a feature part:

<!-- module-authoring-example: project -->

```ts
// tests/features/orders/orders.wiring.ts
import type { WiringOracle } from "@get-modular/conformance";

export const ordersWiring: WiringOracle = {
  providers: {
    "acme/orders/order-lines": "acme/orders/order-lines/memory",
    "acme/orders/orders": "acme/orders/checkout/default",
  },
};
```

```ts
// tests/features/orders/features/discounts/discounts.wiring.ts
import type { WiringOracle } from "@get-modular/conformance";

// A sub-feature keeps its own part at the mirrored path.
export const discountsWiring: WiringOracle = {
  providers: { "acme/orders/discounts/discounts": "acme/orders/discounts/pricing/default" },
};
```

```ts
// tests/features/billing/billing.wiring.ts
import type { WiringOracle } from "@get-modular/conformance";

export const billingWiring: WiringOracle = {
  providers: { "acme/billing/invoices": "acme/billing/invoicing/default" },
};
```

```ts
// tests/features/infra/infra.wiring.ts
import type { WiringOracle } from "@get-modular/conformance";

export const infraWiring: WiringOracle = {
  providers: { "acme/infra/clock": "acme/infra/clock/system" },
};
```

The root test with all root checks:

<!-- module-authoring-example: project -->

```ts
// tests/module/acme.root.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { assemblyFor, entriesOf } from "@get-modular/assembly";
import { checkNamespaces, checkWiring, smoke, type WiringOracle } from "@get-modular/conformance";
import { acmeModules, composeAcme, type AcmeCapabilities } from "../../src/composition/acme.root.js";
import { billingWiring } from "../features/billing/billing.wiring.js";
import { infraWiring } from "../features/infra/infra.wiring.js";
import { discountsWiring } from "../features/orders/features/discounts/discounts.wiring.js";
import { ordersWiring } from "../features/orders/orders.wiring.js";

// Roots are the root's decision, so they live in the root test's own part, not in a feature part.
const rootWiring: WiringOracle = {
  providers: {},
  roots: ["acme/billing/invoicing/default", "acme/orders/checkout/default"],
};
const declarations = entriesOf(acmeModules).map((entry) => entry.declaration);

test("the root builds and cleans up after a failure at every module", async () => {
  await smoke({ api: assemblyFor<AcmeCapabilities>(), compose: composeAcme });
});

test("the root wires what the oracle parts state", async () => {
  const preparation = await composeAcme(assemblyFor<AcmeCapabilities>());
  assert.equal(preparation.status, "prepared");
  if (preparation.status !== "prepared") { return; }
  checkWiring(preparation.composition, [billingWiring, discountsWiring, infraWiring, ordersWiring, rootWiring], { declarations });
});

test("identities lie in the product namespace", () => {
  checkNamespaces({ namespace: "acme", declarations });
});
```

## 18. Identities, namespaces and plugins

The rules are in the CMS: [identity and namespaces](../architecture/common-assembly.md#identity-and-namespaces)
(`<product>/<context>/<name>`, `<product>/<feature>/<sub-feature>/<name>` for a
module created in a sub-feature; ids never change when files or features move; id
segments are a namespace at creation time, not a path, and `checkNamespaces` never
compares ids with paths). Plugin readiness follows
[ADR-0029](../decisions/0029-admit-an-optional-lifecycle-kernel-candidate.md) and
section 4: inert declaration files let a later plugin manifest be generated without
importing implementations. The manifest itself is a follow-up.

## 19. Anti-patterns

| Pattern | Why | Instead |
| --- | --- | --- |
| reaching into another feature's sub-feature, or listing a sub-feature's group in the root | breaks "private by default"; the parent can no longer restructure its subtree | use the parent's republication |
| a sub-feature per class, per endpoint or only to isolate a folder | ceremonial depth | one feature per cohesive capability |
| decorators | class-only, registration by import side effect, the class type does not change so the map loses typing (GM-REQ-012) | an `implement` entry |
| runtime discovery, glob or dynamic imports of modules in production code | nondeterministic, bypasses admission and review (GM-REQ-011) | a static group |
| prototype methods or `this` in ports | `this` is lost on destructuring; the check fails on prototype methods and cannot see object-literal `this` | arrow functions in a factory |
| method signatures or inferred types (`ReturnType<...>`) in port types | bivariant parameter checks accept breaking changes; lint cannot see an inferred type | function-typed properties |
| logic in `*.module.ts`, or anything but the declaration in `*.declaration.ts` | untestable without Get Modular; declarations must stay inert | a use case |
| conditional module lists or variants by flag | wiring depends on run time; `smoke` and the oracle cover one shape | a separate root with its own `profileId` |
| annotated module lists | lose the map check; rejected in the `profileId` form | a tuple or `as const` |
| importing another feature's modules, groups, use cases or adapters | hidden coupling, `duplicate-module`; the feature stops being a brick | its contracts and a slot |
| registries, `get(key)` inputs, service bags, per-instance data captured in closures | a service locator; instances leak into each other (ADR-0031) | declared inputs |
| copying `describeWiring` or a plan into the oracle | the oracle then proves nothing | write it from the decision |
| `any`, double casts or `as never` in wiring or fakes | false type claims | fix the declaration or the fake |
| a string-topic bus or mediator between ordinary modules | hides the provider, payload contract and lifetime | explicit typed slots and commands; observe state through a narrow facet |
| writing another module's store | bypasses its validation and single writer | ask through its command port |
| following both raw and derived state for the same decision | can combine different revisions | follow one authoritative aggregate |
| an event counter or occurrence as a store key | coalescing loses occurrences | a Host-owned delivery contract when every occurrence matters |
| `@get-modular/observation/testing` in production | creates a global synchronization dependency | ordinary command completion and explicit Host readiness |

The first four as short snippets:

```text
// outside orders:  import { pricingModule } from "../orders/features/discounts/composition/pricing.module.js"   // NO
// outside orders:  import { Discounts } from "../orders/composition/orders.contracts.js"                         // yes

@Injectable() class PricingModule {}                         // NO: decorators

const modules = await Promise.all(files.map(f => import(f))) // NO: runtime discovery
```

## 20. Checklists

New feature (top-level or sub-feature first):

- the feature card in its README, with its parent for a sub-feature;
- the directory layout, only directories that hold real files;
- port types, descriptors and the feature map (extending the maps it uses);
- the first module (section 3), its group and its oracle part;
- a root line and one `extends` in the root map (a sub-feature: its parent's group);
- profile and layout-check configuration of the consumer;
- `smoke`, `checkWiring`, `checkNamespaces`, `checkModuleLayout`.

New module:

- identities, port, use case, declaration, module;
- `isolate` test, one group line, one oracle pin (and rows);
- size limits, imports, own-property ports;
- the feature card updated.

Review a feature or module change:

- visibility: only visible features, through contracts; republication for sub-features;
- cycles: downward and lateral edges acyclic, no load-time import cycle;
- group tree mirrors the feature tree; the root lists top-level groups only;
- the oracle was written from the decision, not copied;
- no decorators, discovery, registries, closures over per-instance data, `any` or casts.
- subscriptions belong to the receiving module or a shorter child scope;
- commands return their typed result; state handlers are synchronous and idempotent;
- correlated values are published in one aggregate and narrowing is repeated for every snapshot;
- async ports settle only after their owned cleanup; abort is a request;
- tests close scopes, assert zero live subscriptions and use the public testing waits.

## 21. Module communication

[Module communication in the CMS](../architecture/common-assembly.md#module-communication)
owns the rules. Observation is optional: add it when a module must follow state
owned elsewhere. Its implementation does not give a module authority to change
another owner's state, run work after its scope closes or decide Host readiness.

### 21.1 Choose the mechanism

| Question | Mechanism | Completion and ownership |
| --- | --- | --- |
| Is the value needed only while constructing the module? | Read once through its typed slot or use a declared input | No subscription |
| Must each operation see the durable authority's current answer? | Call its query port | That operation owns its returned result |
| Should a module converge to the newest value when changes arrive? | `ReadonlyStore<Slice>` with `watch` | The subscriber's resource scope owns the subscription |
| Must async work follow the newest value? | The same facet with `load` and a typed query port | The query promise owns physical completion and cleanup |
| Is the request allowed to be rejected, or must its caller know the result? | A command port with a typed result | The owner validates the request and commits its state |
| Must currently subscribed modules receive distinct live occurrences, including equal values? | A typed read-only source through a declared slot | The subscriber owns its listener; the source states ordering, reentrancy and error behavior |
| Must asynchronous work be admitted under load? | A work-delivery port with explicit capacity | Its owner specifies accepted versus processed, buffering, concurrency and overload outcomes |
| Must a delivery obligation survive restart? | An explicit durable Host/domain delivery contract | Its owner specifies storage, acknowledgement, retry and recovery |

Use distinct occurrences as a concrete test: two payments must not become one
payment because delivery was coalesced. Such occurrences are not store state.
Observation 0.1.0 adds no `emit`, event bus, durable log, replay or retry protocol.
A payment's latest status can still be observed through a store. Its command
result and its status projection have different jobs.

#### In-process events and stream composition

Ordinary in-process modules can exchange typed values through declared function
ports. A module boundary alone needs no broker or serialization. Use the
[subscription recipe](#9-resources) for live synchronous notifications and the
[optional adapter fixture](../../tests/assembly/optional-event-adapters.test.ts)
for explicit provider selection. Keep the portable behavior independent of GM;
the outer composition adapter binds its source and owns subscription custody.

Filtering or combining a sequence can be useful in a consuming adapter without
creating a shared event runtime. Native streams and optional libraries differ
in demand, buffering, errors, completion and cleanup. The dated
[library comparison](../../research/module-communication-2026-10/delivery-review-2026-10-25.md#existing-libraries-and-the-stream-question)
retains the inspected versions and alternatives; it is not a current library
adoption or a claim that their guarantees are interchangeable. The newer
[Effect practices](../../packages/effect/docs/practices.md) own that integration's
accepted execution contract and exact qualified peer.

Sequential processing of a push source can still accumulate pending input.
Awaiting one direct caller does not bound all concurrent callers. If work needs
admission, specify queued items, active physical work, waiting producers and
payload sizes separately. The operation owner selects rejection, waiting or
durable admission and retains work through settlement. An unsubscribe or abort
does not supply that completion. Reuse the current latest-only `load` contract
for replaceable state; do not turn indispensable occurrences into coalesced state.

Representative foundation fixtures can establish these boundaries before a real
application adopts them. Extract an optional integration only for a demonstrated
repeated contract; it does not gain Host authority over readiness, routing,
retry or shutdown. The [current reconciliation](../../research/module-communication-2026-10/reconciliation-2026-11-24.md)
separates the retained research, current tests and still-unqualified profiles.

#### Start with a complete session

For live in-process notifications, start from the
[complete ordinary session](../../tests/qualification/effect-communication/neutral-session.ts).
It includes a declared `ProgressSource` dependency, ordinary Assembly construction,
an actual EventTarget producer and subscriber-owned Resources cleanup. It runs
through matched installed packages with Effect physically absent. The
[plain contract](../../tests/qualification/effect-communication/progress.ts) states
what subscription, duplicates and synchronous disposal mean; these are consumer
examples, not additional package exports.

The order is explicit: construct and finish subscribing, publish while the
session is alive, finish its work, close its scope and inspect the close report.
`Resources.setup` owns registration even when a source calls back synchronously.
A consumer releases only its own listener; a sibling and a new session can keep
using the borrowed source. An EventTarget listener must not throw: the platform
reports such an error to its Host, outside ordinary session error handling.

An Effect-native subsystem can instead use the
[complete native session](../../packages/effect/tests/native-session.ts), with
native subscription readiness and bounded PubSub publication. The
[single Effect guide](../../packages/effect/docs/practices.md#start-with-a-complete-session)
also explains adapting an existing neutral callback source. Pure event records
can be shared; native and neutral execution contracts remain distinct.

When following latest state, a subscription limit can be a normal admission
outcome for the consumer. The concrete
[progress watch adapter](../../tests/qualification/effect-communication/watch-progress.ts)
classifies only `observation.subscriptions.limit`, retains its cause and offers
the initial snapshot only after successful admission. The
[ordinary recovery example](../../tests/qualification/effect-communication/neutral-admission.ts)
shows refusal without disturbing an existing watcher, followed by an explicitly
requested subscription after capacity is released. Other errors still propagate;
the helper adds no automatic retry or second limiter. Keep this adapter in the
consumer's composition boundary, where its Resources scope is already owned.

### 21.2 Own the store and publish area contracts

The settings owner below gives two area contracts the same read-only facet.
Adding a logging key later changes the logging contract's consumers, not theme
consumers. The factory keeps the writer private. Its command returns a typed
decision; consumers learn the confirmed new region through state.

The files below form one compiled example. An actual module file wires these
factories through `implement` and `scoped`, using the declaration and static group
recipe in sections 3 and 13. Pass the Host's error port through a declared slot;
each receiving factory takes its own `ModuleContext.resources`.

<!-- module-authoring-example: communication -->

```ts
// src/features/settings/composition/settings.contracts.ts
import { defineContract } from "@get-modular/assembly";
import type { ListenerError, ReadonlyStore } from "@get-modular/observation";

export type RegionName = "eu" | "us";
export type SettingsState = { readonly theme: "light" | "dark"; readonly region: RegionName };
export type CommandResult = { readonly ok: true } | { readonly ok: false; readonly reason: "unknown-region" };
export type CommandsPort = { readonly requestRegion: (region: string) => CommandResult };
export type ErrorsPort = { readonly report: (error: ListenerError) => undefined };
export const Theme = defineContract<ReadonlyStore<Pick<SettingsState, "theme">>>()
  ({ id: "acme/settings/theme", revision: 1 });
export const Region = defineContract<ReadonlyStore<Pick<SettingsState, "region">>>()
  ({ id: "acme/settings/region", revision: 1 });
export const SettingsCommands = defineContract<CommandsPort>()
  ({ id: "acme/settings/commands", revision: 1 });
```

<!-- module-authoring-example: communication -->

```ts
// src/features/settings/composition/create-settings.ts
import { createStore } from "@get-modular/observation";
import type { Resources } from "@get-modular/resources";
import type { CommandsPort, ErrorsPort, SettingsState } from "./settings.contracts.js";

export function createSettings(resources: Resources, errors: ErrorsPort) {
  const store = createStore<SettingsState>({ theme: "light", region: "eu" }, {
    name: "settings", resources, reportError: errors.report,
  });
  const commands: CommandsPort = {
    requestRegion: (region) => {
      if (region !== "eu" && region !== "us") return { ok: false, reason: "unknown-region" };
      store.set({ region });
      return { ok: true };
    },
  };
  const facet = store.readonly();
  return { theme: facet, region: facet, commands };
}
```

`Pick` here selects fields of the ordinary data record. The dependency remains
the full `ReadonlyStore<Slice>`. Pass that complete facet as the supported module contract instead of a
hand-written subset of its methods. The corrected declarations also reject the
known wrong-record assignments through an extracted `watch`; a method subset
still omits the complete read-and-subscribe contract used by this recipe.

The catalog follows only region. It calls an explicit query port and owns one
result aggregate. A ready result can never pair another region's items with the
current region inside one aggregate.

<!-- module-authoring-example: communication -->

```ts
// src/features/catalog/application/ports/query-catalog.ts
export type QueryCatalogPort = {
  readonly query: (region: string, options: { readonly signal: AbortSignal }) => Promise<readonly string[]>;
};
export type CatalogResult =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly region: string; readonly items: readonly string[] }
  | { readonly status: "failed"; readonly region: string; readonly message: string };
```

<!-- module-authoring-example: communication -->

```ts
// src/features/catalog/composition/create-catalog.ts
import { createStore, type ReadonlyStore } from "@get-modular/observation";
import type { Resources } from "@get-modular/resources";
import type { ErrorsPort, RegionName } from "../../settings/composition/settings.contracts.js";
import type { CatalogResult, QueryCatalogPort } from "../application/ports/query-catalog.js";

export function createCatalog(
  deps: { readonly settings: ReadonlyStore<{ readonly region: RegionName }>;
    readonly query: QueryCatalogPort; readonly errors: ErrorsPort },
  resources: Resources,
) {
  const initial = deps.settings.read(["region"]);
  let observedRegion: RegionName = initial.values.region;
  const state = createStore<{ readonly result: CatalogResult }>({ result: { status: "loading" } }, {
    name: "catalog", resources, reportError: deps.errors.report,
  });
  deps.settings.watch(initial, {
    resources, name: "catalog/region",
    onChange: ({ values }) => { observedRegion = values.region; },
  });
  deps.settings.load(initial, {
    resources, name: "catalog/query",
    loader: ({ values }, { signal }) => deps.query.query(values.region, { signal }),
    onLoading: () => { state.set({ result: { status: "loading" } }); },
    onResult: (items, { values }) => {
      state.set({ result: { status: "ready", region: values.region, items: [...items] } });
    },
    onError: (cause, { values }) => {
      state.set({ result: { status: "failed", region: values.region, message: String(cause) } });
    },
  });
  return { state: state.readonly(), observedRegion: () => observedRegion };
}
```

The separate `observedRegion` demonstrates a simple synchronous observer; no
business decision combines it with `state.result`. Consumers of the catalog
depend on the result aggregate alone. Domain and query adapter code receive
ordinary values and their own ports, not `Resources`.

### 21.3 Follow a snapshot, and narrow each new value

Read the exact keys you need and pass that origin-valid snapshot to `watch`.
A change between `read` and subscription registration is caught, including a
change made while the factory awaits acquisition. Do not read a new snapshot
after that await merely to start the subscription: it could hide the change
that the constructed object has not applied.

A snapshot revision counts successful commits. It is not a claim that this
subscriber's values differ from its previous callback. Delivery coalesces
changes and handlers should apply their input idempotently. No external code
relies on callback order among subscribers.

Initial narrowing never narrows future data. If the first catalog result is
`ready`, the next one can still be `loading` or `failed`. A handler branches on
its own fresh `values.result.status`. Literal tuples give exactly selected
fields; a runtime-selected key gives an honestly optional field. Refine that
field before reading it. Do not cast away either uncertainty.

Keep values that must agree in one nested aggregate, as `result` above. Separate
stores or separate raw and derived subscriptions do not form a transaction.
Use one pure mapping function for the initial value and later changes when
building a derived store. A custom equality function, computed dependency
graph or framework-wide reducer is unnecessary for this recipe.

### 21.4 Asynchronous data and completion

`load` takes its first snapshot for keys only and starts with the newest values.
Only one query runs at a time, with at most one newest pending run. A new
followed commit aborts the old signal; after that run physically settles the
newest run can start. A stale success or failure does not publish. There is an
additional currentness check immediately before result publication.

The query promise must include its owned cleanup. An abort notification,
deadline or rejected observer wait does not mean a socket, worker or write has
stopped. Await the actual owned operation before settling the query promise.
If it ignores cancellation forever, the load remains an owned cleanup debt;
the Host chooses escalation and health policy. Do not detach a producer and
return an already-completed promise to make shutdown appear complete.

`onLoading`, `onResult` and `onError` are synchronous. They return `undefined`,
as does a watch handler. They may update a projection owned by the receiving module, but never a key
their own subscription follows. Avoid
long-lived background work started inside a loader: while that loader is
active, its async continuations carry its echo and cascade context.

### 21.5 A child asks through a command

Pass the child `SettingsCommands` through an ordinary required slot. It calls
`requestRegion` in response to its own user action and checks the typed result.
An accepted command means that the owner accepted the request. An idempotent
request may leave the value unchanged, producing no new commit or notification.
Notifications for an effective commit still run in later tasks. A same-turn read of a consumer's projection may see
its previous value. Use an explicit command result when the caller needs an
immediate decision, and leave readiness policy with the Host.

Do not call that command from a handler following region in order to write
region back. Such feedback is an echo even if it crosses an ordinary command
port. Validate and normalize input before the owner's commit.

### 21.6 A parent supplies derived state

A parent owns its own derived store, computes initial state and updates it
through one mapping function, then hands its facet to its children. Each child
owns its subscriptions. A short request or session uses a child resource
scope that closes when that work ends; it does not borrow the parent's
subscription lifetime. Reuse the declared area contract instead of inventing
one topic per child.

### 21.7 Errors, feedback and bounded cost

The Host's reporting port must not throw. A listener throw or invalid return
is isolated and reported; another listener continues and the subscription
remains. A throwing reporter is surfaced as an uncaught exception, so Host
policy must observe it. Signal listeners also must not throw.

In a `ListenerError`, `source` names the reporting store, `subscription` is the
registered name, `revision` identifies the delivered or rejecting state, and
`cause` retains the original failure. `path` is optional and appears only when
the resources provider exposes it. Rejected writes create no revision.
An echo reports at the committing store. Names aid attribution and do not
grant authority or become a service lookup.

The maximum live causal depth is 64; the next effective commit fails before
state changes. The window lasts through a watch delivery task or through the
actual loader run. Later independent work has depth zero. This is a bounded
feedback guard, not durable history or a Host scheduler.

The store retains 65 revision/depth slots per key and one bounded record of its
last live write for initial loads. Memory does not grow with the number of
commits. Snapshots, live subscriptions and active query results still hold
their actual values. Defaults allow 64 subscriptions per scope per store and
8192 per store; use child scopes for short work and choose a different owned
fan-out only when a measured use case needs it. Keep the public API small.

### 21.8 Test complete ownership

This test checks a public result and releases the subscriber before its owner.
It also proves that a rejected command changes no state. The complete fixture
runner additionally checks controlled supersession, an await-time catch-up,
two independent instances, close during work, error attribution, an independent
binding oracle and one root smoke.

<!-- module-authoring-example: communication -->

```ts
// tests/features/catalog/communication.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { createScope } from "@get-modular/resources";
import { liveSubscriptions, settled } from "@get-modular/observation/testing";
import type { ListenerError } from "@get-modular/observation";
import { createSettings } from "../../../src/features/settings/composition/create-settings.js";
import { createCatalog } from "../../../src/features/catalog/composition/create-catalog.js";

test("catalog follows confirmed region and releases its subscriptions", async t => {
  const host = createScope({ name: "test" });
  t.after(() => host.control.close());
  const owner = host.resources.child({ name: "settings" });
  const subscriber = host.resources.child({ name: "catalog" });
  const reports: ListenerError[] = [];
  const errors = { report: (error: ListenerError): undefined => { reports.push(error); } };
  const settings = createSettings(owner.resources, errors);
  const catalog = createCatalog({
    settings: settings.region, errors,
    query: { query: async (region, { signal }) => {
      signal.throwIfAborted();
      return [region];
    } },
  }, subscriber.resources);
  assert.deepEqual(settings.commands.requestRegion("unknown"), { ok: false, reason: "unknown-region" });
  assert.equal(settings.region.read(["region"]).values.region, "eu");
  assert.deepEqual(settings.commands.requestRegion("us"), { ok: true });
  await settled({ stores: [settings.region, catalog.state] });
  assert.equal(catalog.observedRegion(), "us");
  assert.deepEqual(catalog.state.read(["result"]).values.result, { status: "ready", region: "us", items: ["us"] });
  assert.equal((await subscriber.control.close()).complete, true);
  assert.equal(liveSubscriptions(settings.region), 0);
  assert.equal(liveSubscriptions(catalog.state), 0);
  assert.equal((await host.control.close()).complete, true);
  assert.deepEqual(reports, []);
});
```

Public testing waits have a 5000 ms deadline by default; an abort signal can
end the wait earlier. Only explicit `Infinity` removes that deadline. Scope a
wait to the involved stores. Production code never imports these waits and
tests never infer completion from an arbitrary number of ticks.

### 21.9 Practices to keep and practices to reject

Keep explicit subscription ownership, immutable snapshots, honest type
variance, structured completion and observable named errors. Modern state
libraries demonstrate useful local techniques such as narrow subscriptions
and immutable publication; these techniques do not make their whole
architecture suitable for isolated Get Modular modules.

Reject ambient dependency tracking, global buses, proxy-based mutation
authority, subscription-by-import, silent handler failures and occurrence
delivery through coalesced state. Framework batching, UI render timing or a
global flush is not the module's correctness contract. The chosen API has one
owner, an explicit slice and an explicit receiving scope, all visible to an
agent reading the factory.
