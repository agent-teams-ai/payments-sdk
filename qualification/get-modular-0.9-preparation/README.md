# Payments 0.10 preparation

Classification: local TEST preparation from Payments remote main
`f720058842a47869347ad33976cc24d4a37c0dc1`; no release or production adoption.
The previous Payments 0.9 qualification remains historical and is not rerun here.

## Exact authority review

The prior CMS/guide pin is `053f0577e363ffce7dfd0375d5aefe8824ab6ec5`.
Get Modular remote main `2adf2ea794cbdccede514798385fccce65a9fb45` still has the
same document bytes at this preparation read-back. The intended producer
candidate is explicitly `90ade209b27e47c663afe489baa29bd989b6027a`, not moving main.
Its whole CMS and guide are retained beside this record. Actual public source
`f9b4a0e679505540c019cfe4a518c3af19698269` has identical whole-document bytes;
the profile and rejecting test now pin that public revision. The new pin is an
explicit reviewed identity transition, not silent tracking of moving main.

The reviewed delta is ADR-0047: preserve each scoped adapter's captured run-scope
requirement through entries, groups and prepared values; validate all selected
requirements before factories; report invalid context with an empty journal.
Raw factories and adapters remain separate. The guide clarifies the same rule.
The existing Payments entry already uses that shape and retains inference, so
no production adapter, payment API or capability revision changes are needed.
CMS SHA-256 is `2fd49347b46b6b32c57cf3c04021c66116bbfd21311ef7491e38601918920317`;
the profile owns the complete guide hash as well. Accepted ADR bytes are untouched.

Shared-first review: scope authentication, nominal identity and early validation
belong to the existing public GM packages. Payments consumes those contracts and
adds only product-facing type/runtime rejection checks; no local validator or
new runtime mechanism is introduced. The lightweight Promise root keeps one
Resources lifetime owner. Native Effect and dynamic lifecycle kernel remain
unnecessary for this static adapter; they are not newly qualified here.

## Reused TEST evidence and focused corrections

The existing mixed-upgrade delivery rebuilt actual Payments and Sync declarations
against GM Core/Assembly 0.9.0, Resources/Observation 0.3.0 and Conformance 0.7.0.
It passed strict NodeNext/Bundler, one physical peer set, construction/calls/close,
invalid scope before factories and a pure Sync run without scope. Metadata-only
SDK rewriting was independently rejected because old declarations lost scope
requirements. That evidence remains TEST-only: Payments Core reused unchanged
binary bytes with TEST version metadata; Paddle/PostgreSQL were not release-built.

The final producer candidate's versioned TEST commit is
`b363a482729ed91eff2282c35a81ae2ac9426274`. Retained equivalence proves its package
trees/bytes match the tested `83e1ccf9b1c2a6de814588532b35b251d224d950` cohort.
These are not registry release receipts.

The imported future patch had one real negative-test defect: its development
drift literal became the same 0.9.0 as the new valid pin. It now tests 0.9.1.
Independent expected peer values remain literal and unknown/broadened/missing
peers still refuse. New public type probes retain required Resources through
prepared Payments, reject omitted/plain/control facets, and a focused runtime
case rejects invalid/closed scopes before a selected pure witness or payment
factory while preserving a normal payment call and complete close.

Focused checks used macOS ARM64 Node 26.12.1 and TypeScript 7.0.2, with read-only
dependencies from the existing qualified mixed TEST tree. Strict NodeNext and
Bundler passed for the current GM source plus public type probes. The scope case
passed 1/1, pure publication-policy cases passed 2/2, and pinned typed lint passed
all four changed test files with no warnings. The original lost negative was
independently reproduced as `Missing expected exception`. The maintained adoption
command was also run and refused precisely `reviewed catalog version drift`;
this is the expected closed registry gate, not a passing full SDK qualification.
Raw results and the standalone strict TEST project remain in the private handoff.
The adapter's complete source/test set also passed both strict resolvers, and
its focused runtime suite passed 17/17 against the candidate libraries. This
checks existing adapter calls, smoke and lifecycle oracles on the new cohort;
it does not rerun or certify the full four-package SDK qualification.

## Registry admission remains closed

The five intended GM releases are now public. Fresh official version metadata,
SHA-512 integrity and downloaded SHA-256 bytes are recorded in
`qualification/observation/published-artifacts.json`; the old 0.8 receipt is
retained exactly as `published-artifacts-2026-12-26-0.8.json`. Public archive
bytes differ from the earlier versioned TEST archives, so their old receipts
are historical and cannot stand in for this actual installed qualification.

The actual SDK release gate continues to require public Sync 0.5.0, the native
source lock and canonical source/build/packed/Observation qualification. A
separate source-bound TEST Sync archive and a clearly isolated combined Host
may advance testing before that release. Its private TEST registry, if needed
for unpublished internal SDK versions, must never serve GM peers or be presented
as official npm publication. No local archive or forged lock integrity unblocks
the real public Sync baseline. Final independent review and exact-main CI still
belong to a later authorized delivery.

## Installed public-peer checkpoint

Source `fd03406ab67951e3dc3f00cbbc279a7e4659aea8`, tree
`711b171948805f6dea01e8eae88c5c31970a5a56`, was built in an isolated Linux TEST
snapshot against the actual public GM 0.9 cohort. The maintained strict build,
adapter tests 17/17 and shared pack/audit route passed for all four SDK 0.10
archives. This source snapshot borrowed the exact source-bound Sync 0.5 TEST
archive SHA-256 `174685ac390d1ff162c57bfe1ef1f121836c287183e81d3519209c18924c40b4`.

Separate npm and pnpm consumers passed strict peer installation, NodeNext and
Bundler checks with `skipLibCheck:false`, and actual mixed-Host execution on
Node 24.22.1 and 26.12.1. Physical peer checks and both lockfiles bind the real
public GM packages; public LMU 0.6 is installed as an optional peer. No overrides
were used. A finite loopback registry served only explicitly selected unpublished
SDK archives, never GM peers. Its settings and TEST lock stayed outside the
product workspace; the product lock remains byte-identical to the original main.

The finite Promise Host uses one Resources owner. Sync's public portable
`settleUpload` drives an ordinary Payments checkout, then the Host receipt and
acknowledgement. Conflicting input and a new settlement after scope close produce
no extra provider call, receipt or acknowledgement. Managed Payments reads also
refuse after close. The ordinary pure Sync connector remains callable under its
declared NoScope contract; no synthetic Sync revocation is claimed. Native
PowerSync/SQLite and LMU live update execution are not qualified by this fixture.
Native Effect was reconsidered: no Layer or additional lifetime owner is needed
for this passive construction and finite settlement path.

The owned TEST registry stopped successfully. Public Sync 0.5 metadata still
returned 404 at this read-back. Therefore the real public Sync baseline, native
product lock and complete SDK release admission remain closed. No TEST archive
is represented as public, and no CI, push, publication or production was run.
