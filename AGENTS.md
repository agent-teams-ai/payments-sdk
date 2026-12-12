# Payments SDK contributor instructions

**Live-update-first:** before applicable module design, implementation or review, read the [organization rule and maintained executable examples](https://github.com/agent-teams-ai/.github/blob/main/docs/engineering-quality-standard.md#live-update-first-start-here). Check the current example sources and qualification status before copying them; use LMU only for qualified target profiles and keep any temporary fallback explicit in the owning plan/ADR.

Use the [documentation map](docs/README.md) to select the owning contract, guide or evidence for your task.

Implement the accepted `docs/implementation-plan.md` incrementally. Keep payment operations, commercial access, credit accounting and usage independently owned. Core must not import Paddle, PostgreSQL, an ORM, Get Modular, HTTP frameworks or Engineering Foundation. Contract ownership and observable guarantees matter more than file counts.

<!-- agent-teams:quality-standard:start -->
Before planning, implementing or reviewing changes, read and follow the
[organization Engineering Quality Standard](https://github.com/agent-teams-ai/.github/blob/main/docs/engineering-quality-standard.md)
with this repository's instructions, accepted decisions and scoped adoption
profiles. The current link is maintained guidance; it does not replace a pinned
contract, adopt a central successor or certify existing code.
<!-- agent-teams:quality-standard:end -->

Follow the organization [Universal SDK engineering standard](https://github.com/agent-teams-ai/.github/blob/main/docs/universal-sdk-standard.md) and this repository's Embedded profile record in [qualification](docs/qualification.md#universal-sdk-embedded-profile).

Read [the developer stack and adapter boundaries](docs/developer-stack.md)
before selecting dependencies or changing persistence. It records the approved
adapter-local Drizzle choice, source authority and qualification requirements.

Follow the [central repository admission guide](https://github.com/agent-teams-ai/.github/blob/main/docs/repository-admission.md#new-repository-bootstrap)
and the owner-approved [full Feature Module Standard adoption](docs/feature-module-adoption.md).
The [local profile](architecture/feature-module-standard.json) owns module scope,
content pins, public boundaries and enforcement commands. Read the central
[development tools catalog](https://github.com/agent-teams-ai/.github/blob/main/docs/development-tools.md)
before choosing or duplicating shared tooling.

## Language and tooling

Maintained runtime, tests and tooling use TypeScript `.ts` only. No `.mjs` or `.mts` source. TypeScript compiler/parser minimum is 7.0.2. Emit ESM JavaScript and declarations. Tests and tools belong to strict projects; packed NodeNext and Bundler consumers use skipLibCheck:false. Engineering Foundation is development-only. Runtime target Linux Node >=24.22.1 <25 || >=26.12.1 <27 and PostgreSQL 18, subject to explicit qualification.

## Scope and invariants

Four release packages: @agent-teams/payments-core, payments-paddle, payments-postgres and payments-get-modular. The private payments-nowpayments candidate is an integration under qualification with separate sandbox and production factories; it is not a release package or commercial evidence authority, and production stays closed until a real payment qualifies it and the owner enables it. Initial profile: one no-trial monthly price quantity 1; independent one-time top-ups. Observe external unsupported changes without falsely confirming them.

Never auto-retry an external mutation after a durable dispatch marker. Preserve unknown outcomes, immutable facts, stable evidence revisions, causal grant identities, initial-intent guard and owner-local T1/T2/T3 boundaries. No cross-context SQL/UoW. Store and provider DTOs never escape into core public contracts. Hooks are optional read projections, never financial delivery.

Use official Paddle Node SDK. Test-only emulation may control the test process HTTP transport; production adapter must not patch global fetch, import private SDK paths or invent raw API custody. No live credentials or charges in automated tests.

## Verification and work

Prefer end-to-end fixture scenarios and real PostgreSQL integration over large shallow unit suites. Focus isolated tests on complex reducers, precision, concurrency and failure recovery. Expected results must be independent from the implementation. Use no fixed sleeps as correctness oracles.

Commit small coherent changes. Perform and record substantive multi-pass review, fix material findings, and merge only after the required checks and protection rules succeed. Prefer independent GPT-6.1 Sol xhigh reviews when available, but they are not an unconditional merge prerequisite. Do not modify upstream accepted ADRs or existing user projects. Keep CI fast with shared cached install/build artifacts, independent parallel gates and cancellation of obsolete PR runs. Do not disable a required gate to make CI green.

### Review ownership and unavailable AI reviewers (owner decision, 2026-11-06)

ReviewRouter and other external AI code-review providers are advisory, **not required CI or merge gates**. Their outages, incomplete coverage, exhaustion of model capacity or quotas must not turn an otherwise qualified PR into an indefinite wait. The implementing agent must itself perform rigorous, documented passes over the exact PR diff: responsibility/dependency direction (Clean Architecture, SOLID/DDD/DRY), authorization/security, payment correctness and SQL lock/recovery behavior, and public compatibility. Use existing independent test oracles and full applicable E2E gates; record concrete findings, remedies and the reviewed SHA. Repeat the review when the code changes.

Prefer additional independent reviewers when functional, but do not endlessly retry unavailable services. Never claim that self-review is independent model approval; do not dismiss open material findings or bypass *actual required* branch-protection, identity, admission, typecheck or E2E checks. Merge after substantive self-review clears material findings and all enforced gates pass, subject to fresh exact-head/owner checks. This is a review-process decision, not a relaxation of payment correctness or production-deployment qualification.

Q source: https://github.com/777genius/agent-rules/blob/5f1b5aefa96d64448d909ae9c04a823afe145ea8/skills/q/SKILL.md . Apply SRP/OCP/LSP/ISP/DIP and DRY by responsibility, dependency direction, contract and minimum useful boundary.
