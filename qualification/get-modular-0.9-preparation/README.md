# Payments 0.10 preparation

Classification: local TEST preparation from Payments remote main
`f720058842a47869347ad33976cc24d4a37c0dc1`; no release or production adoption.
The previous Payments 0.9 qualification remains historical and is not rerun here.

## Exact authority review

The prior CMS/guide pin is `053f0577e363ffce7dfd0375d5aefe8824ab6ec5`.
Get Modular remote main `2adf2ea794cbdccede514798385fccce65a9fb45` still has the
same document bytes at this preparation read-back. The intended producer
candidate is explicitly `90ade209b27e47c663afe489baa29bd989b6027a`, not moving main.
Its whole CMS and guide are retained beside this record and pinned in the local
profile/rejecting test. This prepares the candidate contract without asserting
that its source or packages have already shipped upstream.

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

At preparation read-back the intended five GM releases and Sync 0.5.0 are not
available as an admitted published cohort. Existing published-artifact receipts
and `pnpm-lock.yaml` are intentionally retained as historical bytes. Therefore
the full adoption gate must reject this unfinished catalog migration; a TEST
archive, forged integrity or no-op check must never unblock it.

After publication, retrieve exact official metadata and bytes, verify dependencies,
peer matrix and hashes, retain the previous receipt, regenerate the native frozen
lock, and update the profile plus its independent artifact-record hash oracle.
Then run the maintained source/build/adoption and installed npm/pnpm/Observation
checks against the actual registry cohort on both supported Node floors. Finally
require independent review, exact-main CI and the unchanged four-package release
route. The private delivery handoff contains exact files, archive hashes and commands.
