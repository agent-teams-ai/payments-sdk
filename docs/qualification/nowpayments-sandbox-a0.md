# NOWPayments — A0 sandbox evidence

Status: **NOT QUALIFIED**. Development-only evidence collection for the owner-requested GetTok crypto payments plan v1.3 (2026-12-06). Not a public SDK adapter, not commercial evidence, not a grant authority.

## Baseline checked

- Payments SDK main: `83d8a68fb6b65d4f745368021a374b38e9c311e0`.
- SDK [#33](https://github.com/agent-teams-ai/payments-sdk/pull/33): open, docs-only, head `894c1db02c78c1f9ba656cd4dee592fd434735d2`.
- GetTok [#13](https://github.com/get-tok/get-tok/pull/13): open, head `8c872e9d719d0db1d1eeb7661f52630317045266` (advanced from plan).
- Desktop [#1362](https://github.com/777genius/agent-teams-ai/pull/1362): open, head `4465d8edf9bb539cc245f6eb3816c069baf93999`. Desktop #982 is outside scope; no Desktop, Platform or GetTok edits.

## Run against an existing synthetic payment

The sandbox account owner should confirm the exact sandbox API base in the [official sandbox collection](https://documenter.getpostman.com/view/7907941/T1LSCRHC?version=latest). The collector refuses production, arbitrary hosts, redirects and path injection. It performs a single GET; no payment creation, money movement, retries, webhook listener, dependency, service or database.

Set `NOWPAYMENTS_SANDBOX_BASE` to the confirmed sandbox base, `NOWPAYMENTS_SANDBOX_PAYMENT_ID` to an existing synthetic payment ID and `NOWPAYMENTS_SANDBOX_SCOPE` to a non-identifying label starting with `a0-`. Set `NOWPAYMENTS_SANDBOX_API_KEY` through the account owner's local secret environment. Never commit the key, copy it into a PR or use live credentials.

On an admitted SDK Node version:

```sh
node tools/capture-nowpayments-sandbox.ts
node --test tools/test/capture-nowpayments-sandbox.test.ts
```

The report contains GET path, scope label, UTC collection time, HTTP status, SHA-256 of response bytes and selected fields. Exact numeric lexemes are kept as strings with their original JSON type, rather than IEEE-754 amounts. Null and absent are distinct. Order identifier is hashed. Review the report before sharing; no raw response, wallet address or auth header is emitted. Keep original response and authentic callback privately for independent comparison and redaction. The report remains NOT_QUALIFIED even for HTTP 200 or a finished status. The collector is not a production decoder or signature verifier and must not be reused as one without qualifying ambiguous JSON and the provider contract.

## Required handoff from the sandbox agent (A0)

Provide actual, cleaned evidence and the precise steps taken, not an assertion that sandbox works. Use one synthetic merchant scope throughout a related case. Link official docs and record the exact environment and time.

| Case | Required evidence | State |
| --- | --- | --- |
| Hosted invoice | POST invoice request and response, checkout behavior, invoice ID versus actual payment IDs, order correlation, second deposit; whether sandbox supports hosted completion | NOT RUN |
| Direct payment fallback | POST payment request and response, GET by actual payment ID, simulated payment case and verified checkout descriptor | NOT RUN |
| Lookup and recovery | Known payment read, authenticated list/filter/pagination, credential requirements, versions, lost response behavior; unknown must remain unknown | NOT RUN |
| Paid value | Requested versus actual collected amount, currency/network, rounding, fees, underpaid/finished, missing/zero fiat proof, supported stablecoin | NOT RUN |
| Authentic IPN | Original callback digest, documented canonicalization, signature verification evidence, replay/late events; distinguish synthetic fixtures | NOT RUN |

Do not run payout, production checkout, real funds or live credentials. Follow the provider's [endpoint reference](https://nowpayments.zendesk.com/hc/en-us/articles/21345824322717-API-and-endpoint-description) and [IPN reference](https://nowpayments.zendesk.com/hc/en-us/articles/21395546303389-IPN-and-how-to-setup). Attach sanitized existing sandbox observations if available instead of needlessly creating duplicate payments.

## Initial verification

Exact blobs of `tools/capture-nowpayments-sandbox.ts` and its tests from commit `22e462af6932903d215a4ece44b57692a65e9a58` were reproduced locally (Git blob SHA verified). Four deterministic tests passed on available Node 22.16.0; this is a smoke test, not admitted Node qualification or real external sandbox. Local TS 5.8.3 with available ambient Node declarations reported conflicting TextDecoder/TextEncoder declarations; no admitted TypeScript 7.0.2 or pnpm install is available locally. Full SDK checks: NOT RUN. Actual provider network and credentials unavailable in this session. No real sandbox claims.

Subsequent source review found two weaknesses in the initial probe: scalar JSON numeric roots could be treated as objects and a credential echoed in an allowlisted field could escape the redaction boundary. Both were fixed in commits `32f2dda9a1cea9aef78479ca008b61ffdb085276` and `378c31f2f583c8b8afe697c08a5e3262b6d1f592`. Exact final source/test blobs `8aed347c9e1192bb47b0c08e021bc71e68196897` and `81c2c009f91ac068340e352704f72a6a68ba5341` were reproduced locally; **5/5 deterministic smoke tests PASS** on Node 22.16.0. Still not a qualified runtime or actual external sandbox.

## Next boundary

Only after A0 evidence establishes the relevant contract gaps: implement the independent `payments-nowpayments` package using public Core ports, extend neutral Core contracts minimally, and qualify packed consumers and existing Paddle/PostgreSQL E2E. Keep financial T3/period/grant ownership in GetTok. Do not alter Core or pin GetTok #13 based on unverified provider facts. PR B must be stacked on the current reviewed GetTok candidate, default-off, and must reuse existing owner/lock/receipt/cycle/grant machinery. No new services or Desktop changes. Product paid-time and fee policy still requires the owner decision in v1.3.
