# Get Modular 0.8 candidate migration

Owner: `payments-sdk/composition`. Scope: the optional static composition and
purchase-observation entries. This is TEST qualification, not production
adoption of dynamic plugins, native Effect or live replacement.

Reviewed CMS/guide transition: `081ae02b49123e14121e100eccfe99f2e74c3600` to
`053f0577e363ffce7dfd0375d5aefe8824ab6ec5`. Complete document bytes are retained
beside this record and hashed by the profile and rejecting gate. The relevant
delta admits optional native Effect construction, clarifies external synchronous
subscription custody, bounds candidate-diagnostic allocation and total selected
entries, and adds authoring references. Existing descriptor-union, fixed identity,
borrowed-input and Promise journal/cleanup rules continue unchanged. Payments
uses Observation watch/load directly, with no external disposer subscription.
Its small static inventory is below the revised bounds.

Native `@get-modular/effect` was explicitly evaluated. This adapter acquires one
passive Promise payment runtime and borrows provider/store ports; its typed
financial outcomes and physical stop/drain protocol already belong to core.
There is no independent native E/R construction, Layer service or structured
concurrent acquisition benefit here. Keep Assembly/Resources as the single
lifetime owner and portable domain packages independent of the executor. A Host
already using Effect may protect its own application work, but must not duplicate
runtime cleanup. A native adapter would require a separate qualified contract.
The optional lifecycle kernel is unnecessary for these static entries.

Shared-first assessment: peer compatibility and nominal entry/scope identity are
owned by Get Modular, with dependency direction Payments adapter -> public GM.
Reuse existing mechanisms; add roughly 60 LOC of payment-specific rejecting
checks, 0 shared runtime LOC. A consumer-local resolver, universal lifecycle
manager or second framework would duplicate ownership without benefit.

The official registry read-back selected the latest artifacts on December 26:
Core/Assembly 0.8.0, Resources 0.2.3, Conformance 0.5.3 and Observation 0.2.2.
`qualification/observation/published-artifacts.json` retains archive hashes,
integrity, registry metadata and publication dates. The previous October 21
manifest is retained under its dated name. These identities prove publication,
not installed consumer success.

Expected checks: `pnpm typecheck`, `pnpm test:modular:adoption`,
`pnpm test:modular`, `pnpm test:packed`, `pnpm test:packed:npm`,
`pnpm release:dry-run` and the Linux `pnpm check` CI route on both supported Node
floors with PostgreSQL 18. Linux-only `toolchain:check` and DB qualification must
not be bypassed on macOS. The packed Observation gate uses strict GM peers with
no GM overrides. Current-source results and remaining limits are recorded below.

## Current candidate evidence

Input source: `4001d8af6477028f7e65d726761cce4902a4cc1b`. Local TEST execution
used macOS ARM64 Node `26.15.1`; it does not establish the Linux runtime profile.

- Official registry metadata and all five archive bytes were retrieved on
  December 26; selected versions match each package's `latest` tag. Catalog and
  lockfile retain exact versions and registry integrity.
- Frozen installation passed with store, cache and temporary directories on the
  external volume. Earlier local attempts were stopped after shared-store I/O
  stalls and SSD space pressure; only this task's stopped temporary cache was
  removed. pnpm 11 needs `pnpm_config_store_dir` for nested commands; the older
  `npm_config_store_dir` variable was ignored and one script invocation stopped
  before its compiler ran. No gate was bypassed.
- `pnpm typecheck` passed the actual Stack TypeScript 7.0.2 production build and
  strict tests/tools project. `pnpm test:modular` passed 16/16 tests, including
  shutdown, physical drain and financial-command/delivery behavior.
- `pnpm test:modular:adoption` passed 20/20 checks, including retained authority,
  exact/cross-minor peer refusals, unknown boundaries, unused descriptor conflicts
  and no-op gate regressions. `pnpm lint:development` passed with no warnings or
  errors. Two formatter wrapping findings were corrected with pinned oxfmt;
  `pnpm format:check` then passed. The original formatting failure is retained
  in the local artifact logs; these final tool edits only change wrapping.
- `pnpm release:dry-run` passed the four real archive audits. The adapter archive
  is `agent-teams-payments-get-modular-0.9.0.tgz`, SHA-256
  `effcca696ec77eedf1e4a13e04b4c4cad9989f0818978140173a2e85d89e519b`.
  Its peers are the admitted minor ranges, its payment Core dependency is exactly
  0.9.0 and optional Observation metadata is retained. Logs are under
  `.artifacts/gm-readiness-local/`; audited archives are under `.artifacts/packages/`.
- Installed mixed-Host qualification belongs to the integration owner. Full
  Linux checks on Node 24.22.1/26.12.1 with PostgreSQL 18, final independent review
  and release admission remain pending. The selected artifact migration stays
  pending that qualification; prior October evidence is not reused for it.

The communication review follows catalog C1/C2 and E1/E2/E3, preserves F10 and
avoids D-9 (multiple physical package brands). Calls and immutable state remain
separate; no financial command is converted into a notification.

The existing PR/main-push CI routes were inspected for the frozen-product
exclusion. Checks checks out only Payments; pinned central repository admission
reads bounded inert consumer configuration and its own central implementation;
identity checks inspect the current PR and central authority. ReviewRouter is
manual dispatch, release uses version-tag/manual events and npm publication is
manual. These paths contain no frozen-product checkout or qualification command.
None was dispatched for this checkpoint. Publication, production admission and
native Effect adoption remain outside this preparation scope.


## Installed mixed Host checkpoint

The integration owner ran a separate TEST Host against real Payments 0.9.0
archives with published Sync 0.3.0, then the prepared Sync 0.4.0 archive
SHA-256 `35d86ae6c91e360ef1b2c5c55c2988899184bda6217259906e37a5ea30c37ea4`.
Both npm and pnpm passed strict peer installation, TypeScript 7.0.2 NodeNext and
Bundler compilation (`skipLibCheck:false`) and actual combined construction,
preparation refusal, injected failure/cancellation, method calls and close.
These owner-reported runs used macOS Node 26.12.1; they are not the complete
packed suite or Linux qualification. Raw outputs are retained under
`qualification/modularity/evidence/`. A separate physical Resources copy of the
same npm release beneath the Payments adapter was rejected by the expected
physical-identity assertion before construction (`duplicate.log`).

The maintained gate now invokes `tools/packed-modularity.ts` from both existing
packed commands. Its baseline comes from the exact Sync development pin, with
Common from the exact catalog. Only the unpublished local payment Core edge is
overridden; Get Modular peers retain normal resolution. The Host source lives
inside its owning Payments test package and reuses its real fixture. The runner
copies that TEST subtree and strict template into the installed consumer. Root
strict tests cover this source; no compiler census exclusion or lint exemption
was added. Typed checks and development lint passed after addressing nullable
archive paths, braces, cleanup through try/finally and actual dev declarations.

## Publication-policy resolution

The existing Foundation 3.0.0 declaration capability correctly rejected raw CMS
caret peers as `workspace.dependency-declarations.external-version-not-cataloged`.
An isolated positive/negative TEST also proved exact named-catalog acceptance and
caret named-catalog refusal with `catalog-version-not-exact`. Published 4.4.0 had
the same constraint. Those findings are retained history, not an unresolved
requirement to migrate Foundation in this delivery.

The selected route keeps source peers and dev dependencies in the exact catalog,
then uses supported pnpm `beforePacking` through one strict emitted hook. The
archive alone receives the four CMS caret values. Its whitelist, development-pin
checks, optional-peer metadata and release archive auditor all reject drift.
There is no install hook, broad pnpmfile enablement, manually maintained JavaScript,
permission change or weakened dependency capability. See the owning adoption guide.

Linux TEST at `workers-fsn1-01`, verified machine-id
`d856d40da5ad4e23b4f67773e5942842`, uses Node 26.12.1, pnpm 11.25.0 and TypeScript
7.0.2 in an isolated source/cache/temp layout. The actual pack-only dry-run passed;
GM archive SHA-256 is `9f0eb62a0bd92efd813c0143b21023f7071a69ef32c5cde28bff4fa38994dd17`.
Full Foundation 3.0.0 and adoption 20/20 passed after correcting mixed-fixture
source boundaries. Further final-gate receipts are recorded below; this is not
npm publication or evidence for a future GM 0.9 line.
