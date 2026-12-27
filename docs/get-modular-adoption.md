# Get Modular composition adoption

## Decision

Payments adopts the Get Modular Consumer Module Standard for the explicit
construction and resource ownership of its optional technical integration
package. The owner is `payments-sdk/composition`. The machine-readable
[profile](../architecture/get-modular-consumer-profile.json) and its
[blocking regression gate](../tools/test/get-modular-adoption.test.ts) define
the precise composition slice. The owner also adopts the full Feature Module
Standard topology for all production source in the four SDK packages through
[the feature ownership decision](feature-module-adoption.md). The current
composition layout has no technical-adapter exception. The two profiles own
different checks: FMS owns production ownership and layer/public boundaries;
CMS owns Get Modular descriptors, declarations, entries, inputs and groups.

The payment domain and application runtime stay in `payments-core`, without
Get Modular, provider SDK, PostgreSQL or ORM dependencies. `payments-paddle`
and `payments-postgres` remain separately owned adapters to core's public
contracts. Installing Get Modular does not turn their private helpers into
composition graph nodes. Their existing source-dependency profile and
rejecting [boundary fixtures](../tools/test/boundaries.test.ts) remain in force.

The package publishes inert `paymentsModule`, `purchaseProjectionModule` and
`purchaseProjectionDisplayModule` entries, groups and declared inputs. A
product Host owns the actual production root, authorized configuration and
resource controls. [fetch-modular.ts](../examples/fetch-modular.ts) is the
materialized reference Host, rather than an SDK-owned application service.
Runtime and optional observation roots have independent wiring/type/lifecycle
tests; the main entry still imports without Observation installed.

## Reviewed authorities and actual artifacts

This local 0.10 preparation reviews the CMS and module-authoring guide at exact
producer candidate [`90ade209b27e47c663afe489baa29bd989b6027a`](https://github.com/agent-teams-ai/get-modular/commit/90ade209b27e47c663afe489baa29bd989b6027a).
The profile pins complete CMS SHA-256
`2fd49347b46b6b32c57cf3c04021c66116bbfd21311ef7491e38601918920317`
and guide SHA-256
`e537cd7a9b2f4e63483582c606a3e6395dc926cbd8a6df2c80ec1adcf6a257e4`.
[Retained candidate authority and delta review](../qualification/get-modular-0.9-preparation/README.md)
record the explicit transition from `053f057`, the single Promise lifetime choice
and incomplete registry admission. This is a TEST preparation, not a claim that
moving upstream main or the intended packages have shipped. Accepted historical
ADRs and payment capability revisions are unchanged.

The intended cohort is Core/Assembly 0.9.0, Resources/Observation 0.3.0 and
Conformance 0.7.0. The [published artifact record](../qualification/observation/published-artifacts.json)
and native lock still retain the historical 0.8 train until actual registry
qualification. The gate correctly refuses this unfinished catalog/record mismatch.
Final admission must retrieve the real registry metadata and bytes, regenerate the
native lock, then update the profile and independent artifact-record hash oracle.
TEST archives cannot substitute for that evidence. Source peers stay `catalog:`;
the archive auditor rejects exact, broadened, missing or unknown published peers.

The organization quality source pin remains
[`c8f3e7ba220241f79292c84c72712653019aa1df`](https://github.com/agent-teams-ai/.github/blob/c8f3e7ba220241f79292c84c72712653019aa1df/docs/engineering-quality-standard.md),
SHA-256 `034ef5cb23a64c2210da81bee8b3403f6abdf0180775a6565959fee69c673b3a`.
Current maintained guidance was read for this delivery; that read does not rewrite
accepted product decisions or silently migrate this separate authority pin.

Engineering Foundation `3.0.0` supplies the shared source graph and development
quality profile described in [its adoption record](foundation-adoption.md).
The repository's FMS checker delegates structural rules to the published
Feature Module Standard kernel. This composition gate calls the real published
Get Modular `checkModuleLayout()` with Foundation's observed files, resolved
import edges and actual classified use-case exports. It rejects unsupported
export classification instead of pretending that a use-case file has no
exports. A separate TypeScript AST inventory checks authored GM declarations,
descriptors, entries, inputs and groups against this profile. No second source
graph, generator or quality scheduler is introduced.

The AST uses the published `typescript/unstable/sync` and
`typescript/unstable/ast` exports of the existing exact compiler `7.0.2`, not a
deep import or an extra parser. Because these public exports are unstable,
upgrading that compiler requires requalifying this small adapter; the gate
rejects an unreviewed compiler change. Native API snapshots and their compiler
process are disposed after every inventory.

## Feature and public boundary mapping

The package is an outer integration with two owned features and two curated
public entrypoints. Each feature has a flat `composition/` directory. Every
runtime entry imports its own separately declared module. Each entry belongs
to exactly one feature group; inputs import only their host declarations.

| Path below `packages/payments-get-modular/src/features/` | Responsibility                                                                                                                                |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `payment-runtime/application/ports/`                     | Explicit frozen payment capability facets and the managed root shape; no framework types                                                      |
| `payment-runtime/application/use-cases/`                 | Track admitted calls and retain physical core work through close                                                                              |
| `payment-runtime/composition/`                           | Named role contracts, configuration/runtime declarations, declared input, scoped entry, feature group and curated public facade               |
| `purchase-observation/application/models/`               | Finite readonly query and purchase display values                                                                                             |
| `purchase-observation/application/ports/`                | Borrowed purchase read only; no financial or lifecycle authority                                                                              |
| `purchase-observation/application/use-cases/`            | Validate/copy a query, derive loading state and detach finite purchase values                                                                 |
| `purchase-observation/composition/`                      | Observation/Resources integration, role contracts, independent declarations and entries, declared inputs, one group and curated public facade |

The package roots re-export only their feature public facades. The main entry
has no Observation import. Query/value semantics remain framework independent;
Observation owns scheduling, latest-only loading, subscription detachment and
physical load settlement. The Host retains resource controls. There are no
empty domain layers or inferred business contexts in this integration package.

Public reads are detached, readonly snapshots, and audited stream selection
exchanges a target-bound opaque `version`. `Read` and `Processing` are
contract revision 6, `Configuration` revision 5 and `Delivery` revision 4:
0.6 changed the evidence flag union and `VerifiedInput`, 0.7 added the
optional line tax split to `ProviderLine` and completion lines, and 0.8
added the `plan_change` completion classification and plan-change
records. The provider and store ports carry these types. `Checkout` and
`Management` are revision 3: their results carry `ErrorCode`, which gained
`payment_declined`, and `Management` gained `changePlan`. The observation
`reader` returns the full `PurchaseRead` and is revision 4. The `view`,
`renderer` and `display` contracts carry transaction flags and the completion
classification in their summaries and are revision 3; its `configuration` and
`commands` stay at revision 1. Capability function
properties are checked contravariantly, so a replacement that requires a
narrower buyer identifier or an extra checkout precondition is rejected.
The version is optimistic concurrency evidence, never operator authorization.

The CMS gate checks direct authored API calls, including aliased and namespace
imports, and compares names/paths with the profile. Its published layout check
observes real declaration/module imports and use-case exports. FMS separately
owns curated facades, source census, dependency direction and mirrored feature
tests. These checks do not infer financial policy or establish runtime behavior;
semantic ownership and lifecycle guarantees retain their scenarios and review.

The test-only [descriptor fragment example](../packages/payments-get-modular/test/module/descriptor-fragments.test.ts)
combines unions of the actual payment and observation descriptors through a
separate `CapabilitiesOf<SourceContracts>` clause per source. The strict test
project proves that the final concrete map retains every existing key and the
complete capability entry, including revision metadata. The ordinary adoption
test gate also requires TS2320 for an unused conflicting value or revision at
the final interface. The existing six-descriptor production maps already use
concrete descriptor unions and need no runtime or public API change. This
recipe concerns descriptor-derived maps; it makes no claim about arbitrary
polymorphic `this` or call-signature inheritance.

## Startup and shutdown guarantees

Preparation remains inert. Failed binding selection reports the exact consumer,
slot, capability, group path and candidate providers; Core diagnostics remain
separate. Host examples retain these details as an error cause instead of
throwing the code alone. Factory failures and created capabilities are private
Host data; do not serialize their opaque contents into logs or HTTP responses.
Every failed/cancelled run still closes its reserved attempt and retains its
cleanup report.

The Host owns provider connections, storage, ingress, workers and pools. The
payment module stops command admission, waits every admitted facet call and
drains actual core/provider work. An SDK deadline does not terminate a physical
promise. The optional projection borrows only a read port and cannot deliver
financial evidence, grant benefits or acknowledge durable delivery.

The successor Observation contract reports `observation.load.still-running` on
escalation while the original close keeps awaiting the loader and its finally
cleanup. The Host retains that patient Promise. Bounded abandon ends only the
caller's wait: it does not release the runtime, pool or pending cleanup. When
the read and cleanup settle, the original close completes without retry and
reverse ordering releases earlier dependencies. An unrelated genuinely failed
cleanup still follows Resources debt semantics and requires Host retention.

### Historical Resources migration

Resources `0.2.0` has a synchronous abort-reentry ordering defect: a reentrant
close can miss an already aborted escalation signal. The upstream
repair was included in `0.2.1` and was retained in the historical `0.2.3` train. The consumer regression now
closes its ancestor synchronously from an abort listener and checks detach and
cleanup order; it requires the repaired published bytes. No deferred-listener
workaround or private Resources fork is retained.

The October published archive and installed-consumer evidence qualified that
repair. The new train requires its own current-source qualification. Candidate success remains TEST
evidence only. The previous train and its limitations remain in the
[historical artifact record](../qualification/observation/published-artifacts-2026-10-20.json).

## Verification and remaining obligations

`pnpm test:modular:adoption` blocks pin/artifact drift, missing owned paths,
unknown authored GM boundaries, layout violations, added exceptions and removed/no-op command
chains. Its disposable mutations prove rejection while an owner-local helper
remains permitted by the composition inventory. The published checker also rejects an extra
use-case export and value imports replaced by type-only declaration/group imports. `architecture:features:check` runs this gate after the FMS checker
and is required by `check:fast`; the existing `test:boundaries` glob
also includes it in full checks and the quality CI lane. Existing source graph
rejection fixtures retain authority for unknown packages/files, forbidden
imports and public boundary bypasses.

`pnpm test:modular` exercises the real published Assembly/Resources/Conformance
packages, independent wiring/namespaces, inert preparation, facet isolation,
two runs, failed startup, cancellation and physical settlement. The new
non-database lifecycle cases use the actual SDK projection and runtime: an
escalated view reports unresolved work while a storage read is held; bounded
shutdown retains its runtime and pool through both read settlement and finally
cleanup, then the patient close completes. The reentrant shutdown case detaches
its real subscriber before dependency disposal. Barriers and public Observation waits replace sleep-based
oracles.

The packed [Observation consumer](../qualification/observation/README.md)
retains its separate NodeNext/Bundler, one-physical-peer, real PostgreSQL,
T1/T2/T3 and optional-main-import qualifications. These are concrete runtime
and artifact claims; the source inventory gate does not substitute for them.
Final source-bound command results belong in the delivery review record.

## Pack-only published peer ranges

Workspace peers and development copies use exact catalog entries under the
unchanged Foundation 3.0.0 declaration capability. Published packages need the
CMS minor range. The single `packPackages` route compiles the strict TypeScript
`tools/published-peers.ts` project using pinned Stack/TypeScript, then passes its
generated `.mjs` file to pnpm 11.25 `beforePacking` for Payments GM only. Other
packages receive no hook arguments. Install keeps `ignorePnpmfile:true`; this
is not a global resolution hook and introduces no SDK runtime dependency.

The hook changes only four admitted peer values, validates their exact development
pins and optional Observation metadata, and refuses another package or unknown
peers. `auditPackageArchive` validates the actual resulting archive manifest in
both local packing and release-candidate admission. A real raw-pack negative test
proves that bypassing the hook produces an archive the auditor rejects; the
qualified path admits the actual tarball. Source and archive policies are separate
representations checked against the same reviewed development cohort.

This uses the existing organization publication precedent at Engineering Foundation
commit `24922c`, not a Foundation capability migration. Config-v3/quality migrations
remain a separate forward TEST proposal and are not needed for this route.
