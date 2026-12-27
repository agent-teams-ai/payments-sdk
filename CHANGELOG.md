# Changelog

## 0.10.0 (unreleased) - Get Modular 0.9 preparation

- Prepare the four-package train for Core/Assembly 0.9, Resources/Observation 0.3 and Conformance 0.7, keeping exact source catalog pins and narrow published peer ranges.
- Retain the new scoped run requirement in declarations and reject invalid scopes before construction. Payment API, financial contracts, capability revisions and storage stay unchanged.
- Registry admission, native lock regeneration and full release qualification remain pending. See [0.10 preparation](docs/migrations/0.10.md).

## 0.9.0 (2026-12-26) - coherent Get Modular Host peers

- Move the optional composition adapter to Core/Assembly 0.8, Resources 0.2.3 and optional Observation 0.2.2, with exact development qualification pins and tested-minor peer ranges. Conformance 0.5.3 remains development-only.
- Retain the reviewed CMS/guide bytes, registry archive identities and rejecting peer-policy checks; packed observation qualification no longer overrides GM peers.
- Keep the shared four-package release train at 0.9.0; the private NOWPayments TEST candidate tracks the same Core version without becoming a release asset. Payment contracts, capability revisions, storage schema and financial behavior are unchanged. See the [migration guide](docs/migrations/0.9.md).

## 0.8.0 (2026-12-13) - mid-period plan changes through Paddle

Mid-period plan changes are breaking for code that switches over SDK unions and for Get
Modular bindings, so this is a minor release. The
[0.8 migration guide](docs/migrations/0.8.md) lists every step. There is no database
schema change, and evidence, receipts and operations written by 0.7 load unchanged.

- Add `changePlan` to move a monthly binding to another monthly catalog price mid-period.
  `prorated_now` bills the prorated difference at once; `next_renewal` switches without
  billing, so the next renewal bills the new price. The new optional
  `OfferSnapshot.planRank` orders the catalog, and core enforces the direction against the
  plan paid for now: `prorated_now` only to a higher rank, `next_renewal` only to the same
  or a lower rank, which also cancels a pending downgrade. The wrong combination is
  `validation`, a missing rank `catalog_mismatch`, and the rule is applied again right
  before dispatch, where a changed answer is `conflict` and an unreadable catalog a stored
  `unavailable`. Ranks come from the current
  catalog by `offerId`, so subscriptions bought before 0.8 need no data migration. The
  request key is the idempotency key. Core re-reads the
  subscription right before dispatch and refuses, without calling the provider, a
  subscription that is not active, has a scheduled change, renews within 30 minutes or
  still bills a different price; an immediate change is also refused while a renewal-time
  change is pending, and a fourth change in one period is `rate_limited` until the
  renewal. Refusals of the request itself (`unsupported`, `ownership_mismatch`,
  `catalog_mismatch`, `validation`) come before any operation exists and are not stored;
  from the fresh subscription read on, every refusal before the provider call is stored,
  including a failed read, so the job runner never sends it later; a change left unsent by a
  stopping runtime or a fenced store answers `pending`, not `unavailable`, and a change
  still unsent 15 minutes after the request is refused rather than sent late.
- A completed `subscription_update` transaction becomes a `plan_change` completion when it
  matches a change this SDK dispatched for the same subscription: one charge line for the
  target price, at most one credit line for the old price with the same rate and period
  end, consistent signed splits and a total equal to their sum. Anything else, including a
  change made in the Paddle dashboard, is held. The fact names the target offer, the
  charge line with its tax split and `planChange` with the source offer, the rate and the
  optional credit. A renewal bills the plan of the last confirmed change whose period
  ended by its start, so a late copy of an earlier renewal keeps its own plan, or the
  target of the latest change when it bills exactly that price before the subscription
  update confirming the change arrives. The binding `offer` stays the plan the current
  period is paid for: an immediate change moves it once the provider shows the new price,
  a renewal-time change only once the next period is observed, so a change scheduled for
  the renewal grants nothing before it is paid. The binding's `planChanges`, also
  published in `subscription_complete` evidence, stays bounded: a change the provider
  never applied is dropped when the next one is sent, and from twelve changes on each new
  change sheds the oldest ones of ended periods when that leaves the held, paid and
  renewing plan unchanged.
- Paddle: `changePlan` sends one target item with `prorated_immediately` and
  `prevent_change`, or `do_not_bill`, and maps the documented item-change refusals.
  Decoder profile 5 reads negative-quantity credit lines and each line's `prorationTerms`.
  As with decoder 4, the first authenticated read of an object after the upgrade is a new
  receipt and can publish one more evidence revision.
- `ErrorCode` gains `payment_declined`; `OperationKind` and `CommercialClassification`
  gain `plan_change`; `CapabilityProfile` gains optional `planChange`; `PaymentProvider`
  gains optional `changePlan`; operations, bindings, read models and completion facts gain
  optional plan-change fields. `ChangePlan`, `PlanChangeOutcome`, `PlanChangeBilling`,
  `PlanChangeTerms`, `BindingPlanChange`, `PlanChangeCompletion` and `ProrationTerms` are
  exported, and so is `paidOffer` (with `PaidPlanSource`), which gives a Host the plan a
  binding is paid for at a moment, the one core judges the direction against.
- Get Modular: `Configuration` advances to revision 5, `Read` and `Processing` to revision
  6 and `Delivery` to revision 4, because their ports carry plan-change records or
  `CompletionFact`. `Checkout` and `Management` advance to revision 3 because their
  results carry `ErrorCode`, and `Management` gains `changePlan`. The observation `reader`
  advances to revision 4 and `view`, `renderer` and `display` to revision 3, because the
  full read and the projection's completion summary carry the classification. Rebuild
  bindings against the new revisions; a Host that hands in its own `PaymentProvider` or
  `PaymentStore` recompiles it.
- All four public packages and the private NOWPayments candidate advance to `0.8.0`; the
  candidate stays private and is not published. Dependencies and peers are unchanged
  from 0.7.

## 0.7.0 - Paddle line tax split and NOWPayments production factory

The Paddle line tax split is breaking for Get Modular bindings, so this is a minor
release. The [0.7 migration guide](docs/migrations/0.7.md) lists every step. There is no
database schema change, and completions retained by 0.6 stay as they are.

The private NOWPayments candidate only adds to its public API, and sandbox and
synthetic receipt identities stay the same. Behavior changes in the candidate only make it
stricter: an expiry naming a `payin_hash` stays held and a `transport` that is not a
function is refused. Error messages that said "sandbox" now name NOWPayments instead (for
example `NOWPayments API key required`, `NOWPayments requires its owned HTTPS webhook
endpoint` and the IPN verification errors); none of them ever contained a secret.
`readSandboxPayment` now checks the API base before the payment id.

- Paddle lines carry Paddle's tax split (decoder profile 4). `ProviderLine` and completion
  lines gain an optional `breakdown` with `subtotal`, `discount` and `tax` in the line
  currency, next to `amount`, which stays the paid line total. Paddle's subtotal is before
  discount and tax and already excludes the tax of a tax-inclusive price, so a consumer can
  check a line against its own price whether tax was added on top or included. Core holds a
  line whose split is negative or in another currency and otherwise passes it through; it
  never compares the split with a price. `LineBreakdown` is exported from
  `@agent-teams/payments-core`.
- Completions and replays without a split stay valid. A transaction whose completion was
  already retained keeps that completion, so its later evidence revisions still carry no
  split, and a later read that reports one is not a conflict.
- Get Modular: `Configuration` advances to revision 4, `Read` and `Processing` to revision
  5 and `Delivery` to revision 3, because their ports carry `ProviderLine` or
  `CompletionFact`. The observation `reader` advances to revision 3, because it returns
  the full `PurchaseRead` with those lines. Rebuild bindings against the new revisions; a
  Host that hands in its own `PaymentProvider` or `PaymentStore` recompiles it.
  `Checkout`, `Management` and the other observation contracts are unchanged.
- NOWPayments: add `createNowPaymentsProductionProvider` and `NowPaymentsProductionOptions`.
  It is a separate contract from the sandbox factory: it requires the production
  NOWPayments scope, refuses sandbox scope, any `simulatedSandboxCollection` value and any
  `transport`, and has no URL option. Both merchant factories take their API base from one
  typed environment table (`https://api-sandbox.nowpayments.io/v1` and
  `https://api.nowpayments.io/v1`), so no configuration value can point one factory at the
  other origin. The SDK cannot tell which account a key belongs to, so consumers keep
  separate secrets per environment. Payments are still created at a fixed rate with
  `is_fee_paid_by_user` defaulting to `true`, and the collection rules (`actually_paid`
  against `pay_amount`, `underpaymentToleranceBps`, surplus not credited, only an expired
  payment with `actually_paid` 0 and no `payin_hash` marked unfunded) are the same in both
  environments, without simulation in production.
- NOWPayments: an expired payment whose read names a `payin_hash` is no longer marked
  unfunded, because the provider saw an incoming transaction. It stays held for review.
- NOWPayments: production receipts use decoder version `nowpayments-direct-v1`; sandbox and
  synthetic receipts keep `nowpayments-direct-synthetic-v1`.
- NOWPayments: unchanged from 0.6.0 and now documented, a `failed` payment stays held for an
  operator even with `actually_paid` 0. The provider documents `failed` only as an error of
  some kind and does not say whether funds arrived, so it is not proof of an unpaid payment.
  The `payin_hash` guard above only applies to authenticated reads, because the IPN does
  not carry `payin_hash`.
- The packed-consumer check runs the production suite against the installed archive too.
- All four public packages and the private NOWPayments candidate advance to `0.7.0`; the
  candidate stays private and is not published.
- The installation guidance starts from npm, where `0.6.0` was the first version published
  through the shared trusted publisher. Verified GitHub prerelease tarballs stay available
  for a candidate before its npm run.

## 0.6.0 - unfunded release flag, Paddle SDK upgrade and npm-ready packages

This release is breaking for code that switches over `EvidenceFlag` and for Get Modular
bindings. The [0.6 migration guide](docs/migrations/0.6.md) lists every step.

- Get Modular `Configuration` advances to revision 3, `Read` and `Processing` to revision 4
  and `Delivery` to revision 2, because the evidence flag union and `VerifiedInput`
  changed and the provider and store ports carry them. The observation `reader`, `view`,
  `renderer` and `display` contracts advance to revision 2.
- Package manifests name their source repository and directory, which npm provenance
  needs. The archive audit rejects an archive without them.
- Upgrade the official Paddle Node SDK to 3.13.0 with decoder profile 3.
- Retain signed simulator notifications as unsupported diagnostics without payment,
  subscription or adverse routes in sandbox and production. Replay preserves that
  disposition and never treats simulated payment or refund data as financial evidence.
- Preserve exact raw presence checks, mapped nullable-field provenance and historical
  receipt custody.
- Treat the SDK's synthetic non-JSON HTTP 429 on a mutation as `outcome_unknown`. A
  structured rate-limit body keeps its `rate_limited` rejection, and each mutation still
  sends exactly one request.
- Resolve documented Paddle rejection codes from own keys only, so an inherited name such
  as `constructor` in an error body stays `outcome_unknown` instead of a known rejection.
- `readPurchase` transactions now carry the derived `pending_adverse` flag while an
  adverse input is pending, matching the published evidence. Get Modular purchase
  projections copy it. Consumers that gate fulfillment on flags should treat it as a hold.
- Authenticated provider reads can now carry adverse facts, and those stay as durable as
  the same facts from a signed notification.
- NOWPayments (private workspace package, sandbox only): add
  `createNowPaymentsSandboxProvider` with a fixed sandbox origin and an owned HTTPS
  `/webhooks/nowpayments` callback; production scope is refused. A later clean read never
  erases an earlier failed, expired, partial, refunded or wrong-asset observation.
- Export `rawSha256` from `@agent-teams/payments-core` for hashing raw provider bytes, next
  to the canonical JSON `digest`. Paddle and NOWPayments use it instead of private copies;
  the algorithm, encoding and existing digests are unchanged.
- Add the `unfunded_terminal` transaction flag and the optional
  `VerifiedInput.adverseUnfunded`. An adapter marks an adverse terminal fact that
  collected nothing; the flag is published only while every retained adverse fact is
  unfunded and no completion or adjustment exists, so a consumer can release an order
  that can no longer be paid. Any later input that names the transaction withdraws the
  flag for good when it is admitted or processed, even if it is quarantined, because a
  late deposit can first appear as an ordinary in-flight read or notification. An unfunded
  fact older than, or undated against, a provider read already reduced for the
  transaction never sets the flag.
  Code that switches over `EvidenceFlag` exhaustively must handle the new value.
- NOWPayments refuses a signed IPN whose number lexeme denotes a different value than
  the number form its signature covers.
- NOWPayments (private, sandbox only) proves the fixed USD quote from the crypto amount:
  `actually_paid` must cover `pay_amount` of the same authenticated read.
  `actually_paid_at_fiat` is no longer used. Overpaid and tolerated completions carry their
  own `apiProfile`; the default receipt profile is now `nowpayments-direct-quoted-v1`
  instead of `nowpayments-direct-synthetic-v1`. Add `underpaymentToleranceBps` (default 0,
  max 500) to both factories. `feePaidByUser` is now optional and defaults to `true`.
  Receipt identity includes the collection policy, so receipts stored by an earlier
  candidate are evaluated again under the new rule instead of being reused.

## 0.5.0 — explicit buyer authority and bounded mutation execution

- Require an explicit buyer-scoped operation query; move privileged inspection to the
  processing capability. Remove the optional-buyer overload instead of retaining a shim.
- Bound per-runtime physical mutation admission before the durable dispatch marker.
  Return a distinct durable `deferred` result without dispatching or consuming the
  worker fault budget when capacity is occupied. Caller deadlines do not release slots.
- Retain absolute provider retry advice on known rejections and private attempt
  diagnostics, without treating an unknown mutation as safely retryable.
- Update all Get Modular contract revisions affected by the public value types,
  tests and independently installed consumers together.

See the [0.5 migration](docs/migrations/0.5.md). Source versions are not npm publication.

## 0.4.0 — full feature ownership and explicit SDK boundaries

- Adopt full FMS for every production package, the published FMS kernel and
  Foundation 2.1.1 source, dependency, coverage and finite suppression checks.
- Keep public application reads detached and readonly; separate provider and
  mutable storage implementation contracts into explicit `/provider` and `/store`
  SPIs. Use target-bound opaque versions for audited subscription selection.
- Preserve immutable operation commands, complete commit-time read-set checks,
  unknown external outcomes, independent consumer T3 and physical drain.
- Use real published Get Modular layout checks without adapter exceptions;
  advance Read and Processing contracts to revision 2 and retain optional hooks.
- Qualify the official Drizzle 1.0.0-rc.5 artifact; optional driver/queue peers
  stay isolated from generic PostgreSQL consumers and the neutral core.
- Add clean output validation, strict source-test execution and rejecting
  architecture fixtures, retaining compiled installed-consumer qualification.

See the [0.4 migration](docs/migrations/0.4.md). This is a source release candidate;
package manifests and local checks do not establish npm publication or merge.

## 0.3.0 — explicit worker transport and custody qualification

The four SDK packages advance together for the deliberate pre-1.0 worker
composition change. Existing 0.2.0 artifacts and durable payment identities
remain unchanged. A source version is not evidence of publication or completed
qualification; see the [hardening plan](docs/reviews/sdk-0.3-hardening/plan.md).

### Corrected runtime floors

- Require official Linux Node `>=24.22.1 <25 || >=26.12.1 <27` after the October 21 security release. Upgrade the host Node installation as well as package dependencies; development-only Undici cannot update built-in fetch. Existing affected binaries are no longer admitted by manifests, tooling or CI.
- Add a bounded loopback regression gate with a fresh unmodified-fetch child and normal-exit assertion through the existing captured-command helper. See the [admission candidate](docs/runtime-security-admission.md) for official artifact/source/probe evidence and pending final hosted qualification. Payment APIs, persisted data and dependency pins are unchanged.

### Queue composition

- Give generic PostgreSQL APIs a checked-out connection capability and local
  row/result contracts. Select the borrowed-pool `pg` adapter explicitly through
  `payments-postgres/node-postgres`; generic runtime/declarations need no driver.
- Keep pg-boss outside the package root's runtime and declaration import graph.
  The bundled adapter is exported only from `payments-postgres/pg-boss`; its
  exact qualified vendor is an optional peer explicitly installed by selecting
  hosts. Another transport no longer installs or loads pg-boss.
- Give the PostgreSQL store a transactional enqueue capability instead of a
  `PgBoss` instance. Keep payment obligations authoritative and allow the store
  to run without a queue.
- Require an explicit transport when constructing the existing PostgreSQL
  worker. Keep claim/settlement, replay, repair, receipt verification and drain
  in that worker; confine pg-boss options, subscriptions and schema knowledge
  to its implementation.
- Preserve repair's bounded selection and fairness by excluding runnable
  transport work before applying the batch limit.
- Keep cold pg-boss admission on the supplied bounded transaction, including
  vendor queue metadata reads. A retained terminal job no longer suppresses a
  replacement wake-up. Retry failed transport cleanup while preserving truthful
  shutdown status and waiting for admitted physical work.

### Custody and lifecycle qualification

- Exercise permanent lost checkout and cancellation responses under both
  host compositions, real PostgreSQL and the official Paddle SDK's synthetic transport.
  Restart, repair and new request keys cannot bypass an unresolved mutation;
  independently justified audited binding resolves it without another dispatch.
- Exercise exact raw webhook bytes, signature rejection after reserialization,
  failed inbox admission and successful redelivery, duplicate consumer delivery and
  independent credit/access acknowledgements.
- Preserve structured Get Modular preparation causes and qualify staged host
  shutdown with a held public purchase read. Record the published Resources
  lifecycle limit without substituting unpublished upstream bytes.
- Add a scoped Get Modular adoption record and executable boundary/artifact
  checks using the existing Foundation source graph and pinned TypeScript AST.
  The record does not claim application-wide FMS or full semantic CMS checking.

### Migration from 0.2.0

Upgrade the four SDK packages together. For node-postgres, install `pg@8.23.1`
and `@types/pg@8.20.0`, import `createNodePostgresPaymentDatabase` from
`@agent-teams/payments-postgres/node-postgres`, wrap the host-owned pool once,
and replace generic `pool` options with `database`. Construct
`createPgBossPaymentTransport` from `@agent-teams/payments-postgres/pg-boss`
at the host composition boundary. Explicitly install `pg-boss@12.38.0`, call its
explicit `bootstrap()` under the migration role, and pass the transport to
`createPostgresPaymentJobs`. Give the store the runner's narrow `queue`
capability. The generic worker no longer returns a raw `boss` or queue name,
and `bootstrapPostgresPaymentJobs` is replaced by the transport's own
bootstrap operation. There is one composition path, without a legacy wrapper.

This change does not turn a remote broker into part of a PostgreSQL transaction.
Another transport must preserve the documented transactional enqueue,
namespace, pending-work and lifecycle contracts. Another storage engine still
requires a separate `PaymentStore` implementation and durability qualification.
Core payment commands, evidence/receipt protocols and persisted identities do
not change.

## 0.2.0 — integration and fixture candidate

The four SDK packages advance together. Existing `v0.1.0` release artifacts
remain unchanged; this entry describes the next source release.

### Get Modular observation

- Add the optional `@agent-teams/payments-get-modular/observation` public
  entrypoint with purchase read projections, real `watch` / latest-only `load`,
  explicit commands and Assembly/Resources lifecycle ownership.
- Use the published coherent Get Modular release train. The Observation peer
  remains optional for applications using only the static integration.
- Qualify the actual packed public entrypoint with real PostgreSQL payment and
  lifecycle scenarios. Remove the duplicate prepublication implementation.

### Storage and provider contracts

- Compile private PostgreSQL schema/query operations with exact
  `drizzle-orm@1.0.0-rc.5-5935859`, preserving the existing transaction owner,
  physical schema version, recovery protocol and explicit concurrency SQL.
- Keep the small declaration correction in the maintainer workspace. Required
  artifact checks prove its scope; fresh npm consumers execute the original
  package without the patch, MySQL or ORM types in the SDK declaration graph.
- Own the existing canonical observation vocabulary in core and map Paddle
  values explicitly. A distinct synthetic provider verifies supported and
  unsupported semantics without changing serialized evidence or decoder versions.
- Report unexpected background handler failures with their original cause and
  bounded work identity/attempt through `PaymentJobHandlerError`. Failed error
  listeners cannot alter durable retry, quarantine or acknowledgement.

### Development quality and boundary validation

- Adopt the complete selected Engineering Foundation profile: shared Node and
  type-aware Oxlint presets, strict project discovery and all six public
  registry/local-source lifecycle commands. Keep tooling development-only.
- Use exact `node-or-bun` 0.2.2 for the existing captured-command tooling
  boundary, with explicit Node ownership, bounded per-stream capture, timeout
  and no retries. Runtime SDK consumers do not acquire this dependency.
- Validate runtime identifiers, scopes and provider outcomes from unknown data
  before typed use. Preserve uncertain mutation outcomes and exercise malformed
  successful proofs in the existing settlement scenario.
- Keep independent consumer fixture payload validation honest: malformed
  completion payloads are held after validated envelope custody. Credit/access
  decision types remain independently owned.
- Preserve hosted qualification evidence under the explicit artifact allowlist.

### Migration from 0.1.0

The Get Modular adapter's peer compatibility changes, so this is a minor
version change under the repository's 0.x policy. Upgrade all four SDK packages
together. Get Modular hosts must upgrade Core and Assembly to `0.6.0` and
Resources to `0.2.0`; hosts using Conformance need `0.4.0`.

Install Observation `0.1.0` only when importing the new `/observation`
entrypoint. Keep one physical peer instance in the host graph. See the
[integration guide](packages/payments-get-modular/README.md) for composition,
selection, refresh and shutdown.

Existing payment commands, evidence/receipt contracts and database schema do
not change because of this Get Modular update. Plain-core applications still
do not require Get Modular, Paddle or PostgreSQL. The existing runtime and
provider qualification limits remain in force.
