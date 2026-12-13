# Accepted plan implementation and review status

The [accepted plan](implementation-plan.md) is a frozen research/design record.
Its statements that checks were planned refer to that design snapshot. This page
maps its P0–P7 stages to maintained implementation and verification. The exact
commit's successful [Checks workflow](../.github/workflows/checks.yaml), logs and
artifacts remain authoritative qualification evidence.

## Current 0.4 delivery

The [full-FMS delivery plan](reviews/full-fms-adoption/plan.md) and
[PR #10](https://github.com/agent-teams-ai/payments-sdk/pull/10) own the current
candidate. All four source packages now have complete feature ownership,
separate provider/storage SPIs and curated public application reads. The
[migration guide](migrations/0.4.md) explains the contract changes. Earlier four-wave
reviews below are historical; current review and fresh qualification are bound
to the reconstructed source, not inherited from the preserved distributions.

## Post-plan additions

The frozen plan lists plan change and proration as outside the v1 public commands. The
owner later accepted mid-period plan changes for GetTok's Upgrade and Downgrade buttons:
one monthly item, `prorated_now` for an upgrade and `next_renewal` for a downgrade,
delivered in [PR #43](https://github.com/agent-teams-ai/payments-sdk/pull/43) on top of
the line tax split that 0.7 released from
[PR #41](https://github.com/agent-teams-ai/payments-sdk/pull/41), and released in 0.8.0.
The [0.8 migration guide](migrations/0.8.md) describes the contract. Quantity, multi-item
and trial changes stay outside the supported profile.

## Plan traceability

| Stage | Delivered implementation | Maintained evidence |
| --- | --- | --- |
| P0 — sources, profile and hooks admission | Frozen reviewed plan, contributor boundaries, explicit unsupported commercial profiles and exact upstream qualification | [Design review reports](reviews/README.md#design-review), [upstream record](upstream-qualification.md), [Get Modular admission contract](../packages/payments-get-modular/README.md) |
| P1 — packages, ports and toolchain | Four independently consumable ESM/declaration packages; core-owned semantic contracts and factories; strict TypeScript and development-only Foundation | [Core exports](../packages/payments-core/src/index.ts), [boundary scenarios](../tools/test/boundaries.test.ts), [packed consumers](../tools/packed-consumers.ts) |
| P2 — local rules and exact evidence | Intent/request identity, mutation uncertainty and authority, immutable facts, source-aware identity/version conflicts, exact monetary/time values and bounded delivery | [Core scenarios](../packages/payments-core/test/features/payment-evidence/core.test.ts), [reconciliation state scenarios](../packages/payments-core/test/features/payment-evidence/reconciliation.test.ts) |
| P3 — durable storage, work and recovery | Explicit PostgreSQL migrations and owner-local T1/T2 commits; durable inbox, revisions, consumer targets and repair obligations; pg-boss wakeups; bounded SQL waits; explicit independent-owner restore protocol | [Durability/fault scenarios](../packages/payments-postgres/test/features/payment-custody/adapters/durability.test.ts), [worker lifecycle/repair](../packages/payments-postgres/test/features/payment-custody/adapters/jobs.test.ts), [bounded reclassification](../packages/payments-postgres/test/features/payment-custody/adapters/reclassification.test.ts), [owner restore](../tests/integration/recovery.test.ts) |
| P4 — official provider adapter | Public Paddle SDK 3.13.0, API1 requests, exact-byte official signature verification, retained raw versus mapped custody, supported commands/observations and bounded reconciliation | [Actual SDK contracts](../packages/payments-paddle/test/features/paddle-integration/sdk-contract.test.ts), [SDK plus database reconciliation](../tests/integration/reconciliation.test.ts), [provider guide](../packages/payments-paddle/README.md) |
| P5 — complete public delivery path | Checkout → authenticated custody → fact/revision → per-consumer delivery → independent owner receipt/decision/effect → producer ACK; separate nonproduction access and credit policies | [Full-system scenarios](../tests/e2e/full-system.test.ts), [consumer protocol](../tests/e2e/consumer-protocol.test.ts), [separate fixture owners](../tests/fixtures/consumers) |
| P6 — two host compositions | Node HTTP with explicit factory, and Fetch with actual published static Get Modular Assembly/Resources; common public protocol and shared fixture owners | [Node host](../examples/node-http.ts), [Fetch/Get Modular host](../examples/fetch-modular.ts), [real modular runtime scenarios](../packages/payments-get-modular/test/features/payment-runtime/composition/payments.module.test.ts), both hosts in the full-system suite |
| P7 — reusable delivery and operations | Strict installed NodeNext/Bundler consumers, package archive audit, compiled durable-host example, integration/operations/qualification guides, optimized required CI and an exact-commit GitHub release candidate workflow | [Getting started](getting-started.md), [operations](operations.md), [qualification](qualification.md), [release process](releasing.md), [independent implementation reviews](reviews/README.md#implementation-review-status) |

The implementation is delivered through [PR #1](https://github.com/agent-teams-ai/payments-sdk/pull/1)
and the integration/release documentation through [PR #2](https://github.com/agent-teams-ai/payments-sdk/pull/2).
All four implementation review waves, their accepted corrections and four
independent remediation rechecks are complete. Their exact subjects, dispositions
and regression evidence live in the [review index](reviews/README.md).
The protected main branch requires successful up-to-date aggregate CI. Release
admission additionally requires a successful exact-commit main-push run; a green
feature-branch check cannot authorize the release.

## Explicit admission boundaries

The SDK 0.3 delivery is tracked in
[PR #6](https://github.com/agent-teams-ai/payments-sdk/pull/6). The
[current qualification and review record](reviews/sdk-0.3-portability/README.md)
binds driver and queue dependency isolation, the separate optional adapters,
connected subscription/credit scenarios, both complete local runtime-floor runs,
four additional critics and the resolved recovery-guide migration finding. This
extends the previously completed four implementation review waves; it does not
relabel those historical reviews as examinations of a newer snapshot.

The SDK 0.2 integration is delivered for review through
[PR #5](https://github.com/agent-teams-ai/payments-sdk/pull/5). Its
[final qualification record](reviews/sdk-0.2-completion/README.md) binds complete
local checks on both supported Node floors and successful exact-source hosted
CI to private Drizzle, published observation, provider vocabulary, worker
diagnostics, maximum-page IO corrections, direct node-or-bun tooling and the
complete selected Foundation profile. The earlier
[integration qualification](reviews/sdk-0.2/qualification.md) retains its own
historical subject. PR state and the exact main-push release manifest establish
subsequent merge and release delivery; a local result does not imply either.

The post-integration [dependency correction and Node runtime investigation](security-qualification.md) are separate from the completed four implementation review waves. The development HTTP harness is qualified on Undici **7.30.1**. The historical investigation reproduced a built-in `fetch` defect in the then-qualified floors. The [2026-10-21 runtime qualification](runtime-security-admission.md) verifies corrected official Node 24.22.1/26.12.1 artifacts, source and bounded unmodified-fetch completion, and raises the runtime policy. The subsequent reviewed deliveries passed their [exact-commit hosted Checks](qualification.md#reviewed-hosted-baselines). Account and deployment gates remain separate; functional GitHub prerelease delivery does not establish production admission.

The P6 Get Modular host uses the coherent published Core/Assembly `0.7.0` and Resources `0.2.1` peer set. The optional public `payments-get-modular/observation` subpath consumes Observation `0.2.0`; Conformance `0.5.0` remains development-only. The [current registry record](../qualification/observation/published-artifacts.json) identifies all five official artifacts, and the [upstream qualification](upstream-qualification.md#october-21-published-get-modular-adoption) binds their publication and installed consumer evidence. [PR #8](https://github.com/agent-teams-ai/payments-sdk/pull/8) delivered this profile with successful main-push checks. Earlier candidate and registry reports remain historical.

The [public purchase read projection](../qualification/observation/README.md) supplies real Assembly inputs/slots, readonly store facets, scoped display watches and latest-only loads. Its required isolated consumer imports the packed package export, checks strict NodeNext/Bundler declarations and one physical peer graph, and runs real PostgreSQL scenarios on both Node floors. The separate static consumer omits Observation. Hooks remain optional read projections and cannot replace financial delivery, consumer transactions or acknowledgements.

The official Paddle.js 1.6.5 browser example is blocked by its published
declarations under the required strict compiler profile, reproduced in both
resolver modes and recorded against official issue #127. The backend checkout
URL flow is available. No declaration suppression or unofficial wrapper is used
to present that browser gate as passed.

Real Paddle account/sandbox behavior, host authorization and product accounting
policy, physical backup/PITR and HA promotion require the selected deployment.
Automated tests use the actual SDK with network-disabled synthetic HTTP responses
and real PostgreSQL; logical independent-owner restore tests do not prove a
physical restore. See [deployment gates](qualification.md#deployment-and-credential-gates).

npm is the default install route and GitHub prerelease archives are the verified
candidate channel. The shared trusted publisher published `0.6.0` and `0.7.0` on
2026-12-12 with provenance and moved `latest` to `0.7.0`; see
[npm publication](releasing.md#npm-publication). A manifest version and a
successful dry run still do not establish npm publication: a later version counts
as published only once its own run's registry evidence exists.

The private NOWPayments workspace candidate includes a fixed-origin, sandbox-only direct-payment provider plus synthetic fixtures since SDK 0.6.0. Its local fixtures cover the fixed USD quote proven from the USDT-TRC20 crypto amount, signed-notification acquisition followed by authenticated read, durable adverse evidence, lost-response no-retry and replay. The sandbox factory defaults `feePaidByUser` to `true` (the buyer pays the provider fee on top of the quote); a merchant can pass `false`. Authentic NOWPayments A0 account/sandbox behavior remains NOT RUN / NOT QUALIFIED; the private package is not published and no production collection is enabled.

SDK 0.7.0 adds `createNowPaymentsProductionProvider` to the candidate, a separate production contract pinned to the production origin from a typed environment table. It refuses sandbox scope and every sandbox-only setting, and the sandbox factory still refuses production scope. Local fixtures cover the origin separation, production IPN verification and the `actually_paid` rule; a `failed` payment stays held for an operator in both environments. Production stays NOT QUALIFIED: no real production payment has been made, and the consumer must keep it closed until one small real payment confirms the rule and the owner enables it.
