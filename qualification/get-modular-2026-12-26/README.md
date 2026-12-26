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
Reuse existing mechanisms; add roughly 40 LOC of payment-specific rejecting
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

- Official registry metadata and all five archive bytes were retrieved on
  December 26; selected versions match each package's `latest` tag. Catalog and
  the regenerated lockfile retain exact versions and registry integrity.
- `pnpm install --lockfile-only --no-frozen-lockfile --ignore-scripts` passed
  with an isolated external store. `node --check` of both changed TypeScript
  tools and `git diff --check` are preliminary syntax/patch checks only.
- Runtime, strict TypeScript, packed and Linux/DB qualification are pending.
  Local installation was stopped after shared-store I/O stalls and SSD space
  exhaustion pressure; only this task's stopped temporary cache was removed.
  No local runtime suite or packed success is claimed. The existing required
  GitHub Checks route supplies Ubuntu 24.04, both Node floors and PostgreSQL 18.
- The previous scoped adoption is retained; this selected artifact migration
  remains pending qualification. Publication, production admission and native
  Effect adoption are outside this preparation checkpoint.
