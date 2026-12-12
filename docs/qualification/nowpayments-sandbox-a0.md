# NOWPayments — A0 sandbox evidence

Status: **NOT QUALIFIED**. Development-only evidence collection for the owner-requested GetTok crypto payments plan v1.3 (2026-12-06). Not a public SDK adapter, not commercial evidence, not a grant authority.

## Baseline checked

- Payments SDK main: `83d8a68fb6b65d4f745368021a374b38e9c311e0`.
- SDK [#33](https://github.com/agent-teams-ai/payments-sdk/pull/33): open, docs-only, head `894c1db02c78c1f9ba656cd4dee592fd434735d2`.
- GetTok [#13](https://github.com/get-tok/get-tok/pull/13): open, head `8c872e9d719d0db1d1eeb7661f52630317045266` (advanced from plan).
- Desktop [#1362](https://github.com/777genius/agent-teams-ai/pull/1362): open, head `4465d8edf9bb539cc245f6eb3816c069baf93999`. Desktop #982 is outside scope; no Desktop, Platform or GetTok edits.

## Run against an existing synthetic payment

Use the documented sandbox API base `https://api-sandbox.nowpayments.io/v1` from the [sandbox collection](https://documenter.getpostman.com/view/7907941/T1LSCRHC?version=latest). Other origins are refused until independently confirmed. The collector refuses production, arbitrary hosts, redirects and path injection. Read mode performs a single GET. The explicitly selected creation modes send at most one simulated POST to sandbox only. No money movement, automatic retry, webhook listener, dependency, service or database.

Set `NOWPAYMENTS_SANDBOX_BASE` to the confirmed sandbox base, `NOWPAYMENTS_SANDBOX_PAYMENT_ID` to an existing synthetic payment ID and `NOWPAYMENTS_SANDBOX_SCOPE` to a non-identifying label starting with `a0-`. Set `NOWPAYMENTS_SANDBOX_API_KEY` through the account owner's local secret environment. Never commit the key, copy it into a PR or use live credentials.

On an admitted SDK Node version:

```sh
pnpm install --frozen-lockfile
pnpm build
node tools/capture-nowpayments-sandbox.ts
pnpm test:nowpayments
```

The report contains GET path, scope label, UTC collection time, HTTP status, SHA-256 of response bytes and selected fields. Exact numeric lexemes are kept as strings with their original JSON type, rather than IEEE-754 amounts. Null and absent are distinct. Order identifier is hashed. Review the report before sharing; no raw response, wallet address or auth header is emitted. Keep original response and authentic callback privately for independent comparison and redaction. The report remains NOT_QUALIFIED even for HTTP 200 or a finished status. The collector is not a production decoder or admission verifier. Duplicate keys at any depth are refused; unknown nested API fields are not interpreted and the original body digest is retained.

## Exercise a new sandbox case only if existing evidence is insufficient

Use the same secret environment and scope as the read example above. In the account owner's sandbox environment, explicitly set `NOWPAYMENTS_SANDBOX_OPERATION=payment`, `NOWPAYMENTS_SANDBOX_ORDER_ID` to a fresh synthetic `a0-` identifier, `NOWPAYMENTS_SANDBOX_PRICE_USD` to an integer from 1 through 1000, `NOWPAYMENTS_SANDBOX_PAY_CURRENCY` to a sandbox-supported asset/network, and `NOWPAYMENTS_SANDBOX_CASE` to one of `success`, `common`, `failed`, `partially_paid`. Optionally set `NOWPAYMENTS_SANDBOX_CALLBACK_URL` to the sandbox agent's existing owned HTTPS receiver. No new receiver or production secret is required. Run the same collector once and retain the payment ID separately. Read the same ID using operation `read`; wait for the provider's simulated lifecycle as appropriate. Never reissue a POST automatically after an HTTP or transport failure; use the retained synthetic order identity to inspect the sandbox dashboard.

For the hosted checkout spike, explicitly use `NOWPAYMENTS_SANDBOX_OPERATION=invoice`, omit the case variable, and use another unique synthetic order. If the sandbox endpoint is unsupported, record that result rather than assuming hosted completion. The collector records invoice response `id` separately from `payment_id` and `invoice_id`; use the sandbox dashboard for the hosted URL, if available. It does not claim invoice creation proves actual payment or callback. A request digest and redacted response fields are evidence to investigate, not SDK payment admission. The provider's [sandbox guide](https://sandbox.nowpayments.io/help/about-nowpayments/how-to-start/i-want-to-integrate-nowpayments) links to its sandbox collection; verify its current supported cases and asset list before sending. Do not use example API keys from public documentation.

## Inspect one invoice payment page

Set `NOWPAYMENTS_SANDBOX_OPERATION=list`, `NOWPAYMENTS_SANDBOX_INVOICE_ID` to a known synthetic invoice, `NOWPAYMENTS_SANDBOX_PAGE` to an explicit zero-based page (default 0), and `NOWPAYMENTS_SANDBOX_LIMIT` to 1–50 (default 10). Use the same sandbox scope and API key, plus the account owner's existing short-lived `NOWPAYMENTS_SANDBOX_BEARER_TOKEN` supplied locally as a secret. The candidate reads one page through the [official client's documented route](https://github.com/NowPaymentsIO/nowpayments-sdk-nodejs/blob/08e14f901804a08914ff88f4f1da7f1820bf2e08/src/client.js). No login, refresh, implicit retry or pagination loop. Redacted reports retain exact row values and observed pagination. Empty pages, ignored filters or incomplete history do not prove nonexecution. Actual sandbox behavior remains to qualify; no raw receipts or credentials belong in a PR.

## Verify an existing sandbox callback without a new receiver

Use the original body bytes and the `x-nowpayments-sig` header from the sandbox agent's existing receiver. Set `NOWPAYMENTS_SANDBOX_OPERATION=ipn`, `NOWPAYMENTS_SANDBOX_IPN_BODY_FILE` to the owned local fixture path, `NOWPAYMENTS_SANDBOX_IPN_SIGNATURE` to the captured signature, and `NOWPAYMENTS_SANDBOX_IPN_SECRET` via the sandbox owner's local secret environment. Run the same collector once. Do not publish original callback bodies, the IPN secret or credentials. The report emits only a body digest, candidate signature-match boolean and NOT_QUALIFIED marker.

This candidate follows the provider guide's recursive object-key sort and JSON.parse/JSON.stringify number normalization for bounded nested objects, including the documented fee object. Duplicate keys, arrays, unusual keys, oversized bodies, excessive depth and non-finite numbers remain refused until authentic samples confirm the full contract. A false match or unsupported representation is a recorded A0 finding; do not try alternate algorithms until one passes. A true match on a synthetic vector is not authentic IPN evidence, scope binding, replay protection, paid-value proof or authorization to issue a grant. There is no HTTP listener or new infrastructure.

## Required handoff from the sandbox agent (A0)

Provide actual, cleaned evidence and the precise steps taken, not an assertion that sandbox works. Use one synthetic merchant scope throughout a related case. Link official docs and record the exact environment and time.

| Case | Required evidence | State |
| --- | --- | --- |
| Hosted invoice | POST invoice request and response, checkout behavior, invoice ID versus actual payment IDs, order correlation, second deposit; whether sandbox supports hosted completion | RUN 2026-12-11 (dashboard payment link), see below |
| Direct payment fallback | POST payment request and response, GET by actual payment ID, simulated payment case and verified checkout descriptor | RUN 2026-12-11 through `createNowPaymentsSandboxProvider`, see below |
| Lookup and recovery | Known payment read, authenticated list/filter/pagination, credential requirements, versions, lost response behavior; unknown must remain unknown | Known read RUN; list/pagination NOT RUN (needs a dashboard JWT) |
| Paid value | Requested versus actual collected amount, currency/network, rounding, fees, underpaid/finished, missing/zero fiat proof, supported stablecoin | RUN: sandbox reports zero collected value, see below |
| Authentic IPN | Original callback digest, documented canonicalization, signature verification evidence, replay/late events; distinguish synthetic fixtures | RUN: 11 genuine signed IPNs verified, see below |

Do not run payout, production checkout, real funds or live credentials. Follow the provider's [endpoint reference](https://nowpayments.zendesk.com/hc/en-us/articles/21345824322717-API-and-endpoint-description) and [IPN reference](https://nowpayments.zendesk.com/hc/en-us/articles/21395546303389-IPN-and-how-to-setup). Attach sanitized existing sandbox observations if available instead of needlessly creating duplicate payments.

## Initial verification

Exact blobs of `tools/capture-nowpayments-sandbox.ts` and its tests from commit `22e462af6932903d215a4ece44b57692a65e9a58` were reproduced locally (Git blob SHA verified). Four deterministic tests passed on available Node 22.16.0; this is a smoke test, not admitted Node qualification or real external sandbox. Local TS 5.8.3 with available ambient Node declarations reported conflicting TextDecoder/TextEncoder declarations; no admitted TypeScript 7.0.2 or pnpm install is available locally. Full SDK checks: NOT RUN. Actual provider network and credentials unavailable in this session. No real sandbox claims.

Subsequent source review found two weaknesses in the initial probe: scalar JSON numeric roots could be treated as objects and a credential echoed in an allowlisted field could escape the redaction boundary. Both were fixed in commits `32f2dda9a1cea9aef78479ca008b61ffdb085276` and `378c31f2f583c8b8afe697c08a5e3262b6d1f592`. Exact final source/test blobs `8aed347c9e1192bb47b0c08e021bc71e68196897` and `81c2c009f91ac068340e352704f72a6a68ba5341` were reproduced locally; **5/5 deterministic smoke tests PASS** on Node 22.16.0. Still not a qualified runtime or actual external sandbox.

## Continued A0 development (2026-12-06)

The explicit sandbox payment/invoice modes reuse one bounded HTTP capture path; production refusal, exact numeric field capture, no implicit repeat, invoice/payment separation and synthetic order redaction are covered by deterministic tests. Local Node 22 smoke: **8/8 PASS**, on source blob `15067bf5d7236965fb86cf05d80f2092e0220ccc` and test blob `112ee7289f6a8d9f0f162ff8561fe30612c5e8bb`. The earlier exact-head build passed TypeScript and FMS but failed the formatting gate. A subsequent diagnostic run [47690351413](https://github.com/agent-teams-ai/payments-sdk/actions/runs/47690351413) printed the pinned formatter diff and identified the missing test-body type guard; both were fixed. The temporary workflow diagnostic was removed and the workflow restored byte-for-byte to blob `c12406296afbfcb0cf3189abb5bff831feca1516`. No required check was relaxed.

At this checkpoint external A0 was NOT RUN (see the [2026-12-11 run](#real-sandbox-evidence-2026-12-11) for the later evidence): no actual sandbox account credentials, authenticated responses or signed callbacks are available in this session or the searched project handoffs. The sandbox account owner/teammate must attach the sanitized evidence listed above or run the collector in their authorized sandbox environment; no secret belongs in a PR or chat. Whole-dollar creation is a deliberately narrow test-only probe, not the product money model. No independent SDK adapter or GetTok product change is claimed here.

## IPN candidate and exact-head regression checkpoint

The previous source head `7b0e36a9fbf02fdce6ca3dba597fe92debca0c66` completed [Repository admission](https://github.com/agent-teams-ai/payments-sdk/actions/runs/47690915788) and [Checks](https://github.com/agent-teams-ai/payments-sdk/actions/runs/47690915564), including build, quality, both Node/PostgreSQL matrices and Required checks. That is historical exact-head regression evidence, not A0 qualification. The recursive-object IPN candidate and root/nested duplicate-key checks have independent fixed HMAC/body-digest test data, tests for altered bodies/secrets, invalid signatures, ambiguous inputs and unsupported array/key/number representations. Current head requires its own complete CI; actual external callbacks are still NOT RUN.

## Candidate package extraction

The bounded transport, receipt parser and IPN candidate now have one owner in the private `@agent-teams/payments-nowpayments` workspace package. The A0 CLI uses its public candidate exports; tests are owned by the integration feature and run through the existing scenario matrices. Raw acquisition retains original response bytes separately from redacted inspection. No Core, SQL, GetTok, Paddle, Desktop, financial classification, or live dispatch changes. The package remains private and excluded from the four release archives until actual A0 qualification and the real PaymentProvider implementation.

## Owner-authorized synthetic continuation

The owner authorized implementation before authentic external A0 qualification (2026-12-06). The synthetic SDK path uses direct POST /payment and actual payment identity, one exact USD fixed quote, no provider line/customer/subscription fabrication, a single stablecoin fixture (USDT TRC20), explicit gross fiat proof and exact asset collection. This is a proposed conservative synthetic policy, not production-approved fee or finality semantics. No invoice is treated as a payment. The factory requires a synthetic credential and caller-supplied fixture transport; production is refused. Authentic sandbox and production admission remain separate gates.

For actual external admission, only after A0 evidence establishes the relevant contract gaps: implement the independent `payments-nowpayments` package using public Core ports, extend neutral Core contracts minimally, and qualify packed consumers and existing Paddle/PostgreSQL E2E. Keep financial T3/period/grant ownership in GetTok. Do not alter Core or pin GetTok #13 based on unverified provider facts. PR B must be stacked on the current reviewed GetTok candidate, default-off, and must reuse existing owner/lock/receipt/cycle/grant machinery. No new services or Desktop changes. Product paid-time and fee policy still requires the owner decision in v1.3.

### Synthetic notification acquisition

Normal signed notifications with an identified payment are retained as a neutral read request in the existing inbox, without fabricating a provider version. The worker admits a separately authenticated GET receipt before marking the notification processed. A failed or unversioned read leaves that original obligation retryable; replay after restart does not need a new signature or new checkout. Adverse and explicitly inconsistent callback fields remain on the held-observation path. Authentic callback bytes, provider-specific IPN serialization details and paid-value semantics are still subject to A0 qualification.

## Current private synthetic-adapter snapshot (2026-12-08)

This section supersedes the earlier collector-only implementation checkpoint above; it does not change the external A0 status.

- Candidate SDK revision: `c69b004d5822c34c4ce11966333745eeddb24b45` (PR #34); current SDK main before this candidate: `e446eeedcb716b59329a49f041bcc42a7413e385`.
- `@agent-teams/payments-nowpayments@0.5.1` is a private workspace package. It depends on the public Core contract only. It has a synthetic fixture factory and a separate direct-payment sandbox factory. The latter accepts only `provider=nowpayments`, `environment=sandbox`, a merchant sandbox API key and an owned HTTPS `/webhooks/nowpayments` callback; the API origin is fixed to the official sandbox and production scope is rejected.
- The executable profile is deliberately narrow: direct `POST /payment`, one fixed positive USD quote, USDT TRC20, exact payment identity, authenticated `GET /payment/{payment_id}`, and manual one-time monthly benefit periods owned by GetTok. It does not create a fake subscription, provider price line, customer, recurring stream, invoice-as-payment, payout or automatic renewal.
- A signed IPN is a durable acquisition signal, not paid evidence. Completion requires the independent authenticated payment read, matching order/payment identity, `finished` (or `partially_paid` within the configured tolerance), the quoted `price_amount` in USD and enough crypto received for the quoted `pay_amount`, plus the supported asset/network. The fiat valuation is not used; the 2026-12-12 section below supersedes the earlier gross fiat rule. Net `outcome_amount` is not used as gross paid value. Raw callback/response bytes are retained separately from redacted qualification fields; duplicate JSON keys, unsupported serialization and oversized bodies are rejected.
- Terminal or contradictory facts from either a signed IPN or an authenticated API read are retained as adverse custody. A later clean positive read cannot erase an earlier failed/expired/partial/refunded, wrong-network or wrong-paid-value fact. This invariant is exercised by the synthetic provider tests.
- The sandbox factory is executable against the documented direct-payment and authenticated-read endpoints, with the fixed-origin transport covered by deterministic HTTP fixtures. The candidate is not a production adapter and has not been qualified against an authentic merchant. It is not published. At this checkpoint the external A0 table above was **NOT RUN / NOT QUALIFIED**: no authentic account-owned API response, real signed IPN, invoice/payment identity lifecycle or actual paid-value observation was claimed by local fixtures or CI. The [real sandbox run of 2026-12-11](#real-sandbox-evidence-2026-12-11) later filled most of the table; production remains not qualified.
- The sandbox adapter defaults `feePaidByUser` to `true`, so the buyer pays the NOWPayments fee on top of the quote; a merchant can still pass `false`. The gross USD quote and gross paid amount remain separate from provider payout/fees.
- Remaining A0 questions are external-contract questions, not permission to weaken the code: hosted invoice versus direct checkout support, exact lookup/list behavior and credentials, pagination/late redeposit semantics, actual paid fiat and fee behavior, supported USD stablecoin networks/minimums, authentic callback serialization/retries, and merchant/account restrictions.

## Real sandbox evidence (2026-12-11)

Run from an isolated Linux worker against `https://api-sandbox.nowpayments.io/v1` with a dedicated sandbox API key and the store IPN secret, both kept in a mode 600 file and never printed. The IPN URL was a temporary public HTTPS tunnel to a loopback receiver that stored raw bytes and the `x-nowpayments-sig` header. Wallet addresses were reduced to length and checksum validity. Status remains NOT QUALIFIED for production; this is sandbox behaviour only.

- **API surface.** `GET /status` 200 without a key, authenticated routes 403 without a key. `usdttrc20` is listed by `GET /currencies?fixed_rate=true` and selected by `GET /merchant/coins`. `GET /min-amount` for `usdttrc20` to the BTC payout gave 9.667733 USDT (about 9.64 USD). A key only reads payments created with that key: payments from the dashboard or from an older key answer `404 Payment not found`.
- **Direct payment through the SDK factory.** `createNowPaymentsSandboxProvider` created payment `6180314270` for a 20.00 USD fixed quote: `waiting`, a 34 character TRON address with a valid Base58Check checksum, `pay_amount` 24.817146 USDT. A collector payment for the same price without a fixed rate asked 19.92775 USDT, so the sandbox fixed rate added about 24 percent. The POST response returns `payment_id` as a string, the GET returns a number.
- **Simulated completion.** Without a `case`, the sandbox finished every direct and hosted payment by itself about 70 to 80 seconds after creation, with no deposit. `case=failed` and `case=partially_paid` produced `failed` and `partially_paid`; `case=common` stayed `waiting`.
- **Paid value.** Every simulated payment, including `finished`, reports `actually_paid` 0. The authenticated GET has no `actually_paid_at_fiat` and no `network` field at all; the IPN carries `actually_paid_at_fiat` 0. The exact rule therefore holds every sandbox payment as adverse (observed: `adverse_direct_payment_evidence` for the finished read). The sandbox factory now has an opt-in `simulatedSandboxCollection` that treats exactly zero on a `finished` payment as the full fixed quote; partial and mismatched amounts stay held, and the synthetic factory and any non-sandbox scope keep the exact rule. Because the real GET never contains `actually_paid_at_fiat`, the exact rule can also never complete a payment from an authenticated read outside the sandbox. That needs a separate owner decision before any production profile.
- **Authentic IPN.** 11 genuine IPNs (`waiting`, `finished`, `failed`, `partially_paid`) verified with `verifySandboxIpn`, the provider's `verifyWebhook` and an independent recursive-sort HMAC-SHA512. The first delivery carries a nested `fee` object, `actually_paid_at_fiat`, `parent_payment_id`, `payment_extra_ids` and a numeric `updated_at` in milliseconds. Retried deliveries are different bytes: they omit those five fields, so they get a different body digest and receipt.
- **Lost ACK and retries.** With the store setting at one recurring notification, a finished payment whose IPN was answered 500 got exactly one retry about 90 seconds later and then nothing: the notification is lost for good. With three recurring notifications at one minute, two 500 answers were followed by a delivered retry, and one more identical delivery arrived after the successful 200. Consumers must therefore deduplicate and must not rely on IPN alone.
- **Hosted invoice.** Dashboard payment link `6056103131` (20 USD, fixed rate). Choosing USDT TRX on the hosted page created payment `5734300058`; invoice and payment IDs differ. The asset step quoted 20.034039 USDT and the deposit step then asked 24.822984 USDT with a 20 minute timer. The hosted page reached "Paid successfully" without a deposit while the dashboard showed `Actually paid 0 USDT`.
- **Dashboard tools.** Each payment offers "Send IPN notification" (used as a replay) and, for partial payments, "Change status to finished". The store-level webhook URL is empty, so dashboard-created payments send no IPN.

## Paid-value rule after the sandbox evidence (2026-12-12)

The exact rule above required `actually_paid_at_fiat` to equal the quote. The real authenticated GET has no such field, and the IPN reports it as 0 (also in the provider's documented IPN example), so that rule could never complete a real payment. Reading the fiat value from the signed IPN after a matching read was also rejected: it would merge fields from two receipts, which Core forbids for a fixed price; a refresh-only recovery (IPN lost for good, as observed) would never complete; and the field is a market valuation that the sandbox and the documentation report as 0.

The adapter now proves the quote from the fixed-rate payment itself: the read must report the quoted `price_amount` in USD, `usdttrc20`, the same order and payment, and `actually_paid` of at least `pay_amount` minus `underpaymentToleranceBps` (default 0, at most 500). An overpayment completes the quote and is labelled for review; a shortfall beyond the tolerance stays adverse until an operator decides. An `expired` payment with `actually_paid` exactly 0 stays adverse but is marked unfunded, so a consumer can release the order; any later notification or read of the payment withdraws that mark, so a late deposit that first shows up in flight cannot leave a released order behind. Signed IPN number lexemes must denote exactly the value the signature covers. The package README lists every outcome. The rule trusts the `pay_amount` of the same authenticated read and does not compare it with the amount the checkout returned. Production remains **NOT QUALIFIED** until a real production payment is observed with this rule and the owner makes the separate production-profile decision required above.

## Production factory in source (2026-12-12)

The package source now has `createNowPaymentsProductionProvider`, a separate contract pinned to `https://api.nowpayments.io/v1` that applies the same rule without any simulation. The A0 collector above still refuses production. The factory existing is not qualification: production stays **NOT QUALIFIED** until one small real payment confirms the `actually_paid` rule and the owner enables it in the consumer. A `failed` payment is not marked unfunded in either environment, because the provider does not document it as final or say whether funds arrived, and an expiry whose read names a `payin_hash` stays held as well.

