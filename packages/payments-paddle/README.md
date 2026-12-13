# Paddle Billing adapter

`@agent-teams/payments-paddle` implements the core payment capabilities with the public API of `@paddle/paddle-node-sdk` 3.13.0. It does not own a database, HTTP endpoint, application authentication, product access, or credit grants.

**Runtime security qualification, 2026-10-21:** use the corrected official Linux Node **24.22.1 LTS** or **26.12.1** floors. Verified binaries contain Undici **7.30.1** / **8.12.2** and complete the bounded unmodified global-fetch probe normally. The [current runtime qualification](https://github.com/agent-teams-ai/payments-sdk/blob/main/docs/runtime-security-admission.md) retains artifact/source evidence, and the [reviewed hosted baselines](https://github.com/agent-teams-ai/payments-sdk/blob/main/docs/qualification.md#reviewed-hosted-baselines) passed. Each later revision requires its own reviewed CI; separate account/deployment gates remain required before production use. Updating development-only Undici does not patch the production runtime; no live Paddle attack or account qualification is claimed.

```ts
import { createPaddleProvider } from "@agent-teams/payments-paddle";

const provider = createPaddleProvider({
  scope: {
    applicationId: "app",
    provider: "paddle",
    paymentAccountId: "stable-merchant",
    environment: "sandbox",
  },
  apiKey: process.env["PADDLE_API_KEY"]!,
  apiVersion: 1,
  webhook: {
    endpointId: "version-1-destination",
    secret: process.env["PADDLE_WEBHOOK_SECRET"]!,
    apiVersion: 1,
  },
});
```

Configure that notification destination for API version 1 separately. The adapter pins `Paddle-Version: 1` through the SDK's public `customHeaders` option; an API credential's account default does not configure a notification destination. Stable merchant/application/environment configuration supplies the scope. Event metadata never supplies authority.

## Operations and outcomes

`createCheckout` creates an automatic transaction with one server-selected price, quantity one, and a namespaced correlation hint. The core must commit its provider-ID binding before releasing checkout instructions. A successful create is checkout preparation; final `completed` evidence and saved ownership/commercial bindings determine fulfillment.

`readTransaction` and `readSubscription` return validated neutral observations with provider timestamps. For durable API acquisition, `readTransactionInput` and `readSubscriptionInput` return the complete source receipt, with its explicitly SDK-mapped/lossy diagnostic JSON and digest, for core admission. `cancelSubscription` always sends explicit `immediately` or `next_billing_period`, and acknowledges only the corresponding observed state. Period-end cancellation returns the actual scheduled timestamp. It never substitutes immediate cancellation for period-end cancellation.

`openPaymentUpdate` uses the SDK's `getPaymentMethodChangeTransaction`. Despite HTTP GET, the provider can create a transaction. It uses mutation uncertainty handling and receives no automatic retry. A payment-method change completion supplies management evidence, rather than a new commercial purchase.

`changePlan` replaces the subscription's single item with the target price, quantity one, in one `PATCH /subscriptions/{id}`. Paddle removes every item the request omits, so the old price is never sent and no custom data is touched. `prorated_now` sends `proration_billing_mode: prorated_immediately` with `on_payment_failure: prevent_change`, so a declined charge leaves the subscription unchanged. `next_renewal` sends `do_not_bill`: the price switches at once without a charge and the next renewal bills it. Success needs the response to name the same subscription with exactly the target item; anything else is `outcome_unknown`. Paddle refuses changes while the subscription is `past_due` and within 30 minutes of renewal; core refuses both before dispatch, and the documented error codes still map to known rejections, including `payment_declined` for a declined or missing payment method.

`createManagementLink` is disabled by default. Enabling it requires a host callback that authorizes the entire Paddle customer account. Subscription IDs select navigation links; they do not establish a subscription-only security boundary. The returned overview URL is ephemeral sensitive data and is not retained by this adapter.

The SDK performs one request and does not offer a public per-request timeout/AbortSignal. This adapter adds no hidden retry, raw HTTP client, global fetch interception, private SDK access, or fake cancellation. A network, JSON, or mapping failure after a mutation can follow a provider effect and returns `outcome_unknown`. Documented rejection codes translate to neutral categories; new/unknown mutation errors remain unknown. The SDK exposes HTTP status on API errors; this adapter keeps code-based outcome classification. Response request IDs are not returned on its public error objects.

## Webhook custody and decoding

Call `verifyWebhook` with the unchanged body and signature header immediately. The official SDK authenticates the exact string. UTF-8 byte bodies use a fatal decoder. The minimum event envelope is validated and original body retained, including unknown fields and types. Notification ID is excluded from the stable event envelope digest. Unsupported known shapes are retained as non-granting observations; known adjustment routing is preserved for pending-adverse barriers.

Signed simulator event IDs (`ntfsimevt_` followed by 26 lowercase alphanumeric characters) are retained as `unsupported` with reason `simulated_event` in sandbox and production. They carry no transaction, subscription or adverse route, even when their payload names a real entity. Simulation proves delivery custody, not payment, renewal, refund or access; durable replay keeps this disposition.

Only acknowledge delivery after the core's durable admission. Later processing may call `normalizeVerifiedWebhook` on an input loaded from trusted storage. It verifies stored body/identity integrity and uses the retained authentication context; it never applies the SDK's five-second signature-age window to an old receipt.

Raw JSON preserves absent versus explicit-null fields. Mapped API evidence has a different source and never claims to retain original response JSON. Under the declared API1/SDK3.13/decoder3 trust profile, mapped nulls in price billing cycle/trial, item/line proration, and subscription scheduled change mean semantic absence with `schema_assumed_null` provenance. Decoders 4 and 5 keep that profile. Decoder 3 adds the simulation disposition; stored receipts keep their original source metadata, and an explicit replay produces a new decoder projection without rewriting retained bytes. Other collapsed optional fields remain unknown. Non-null monetary evidence is runtime checked. Exact amounts remain integer strings; full timestamp fractions and provider transaction-line identities are retained.

Decoder 4 adds each line's tax split. A line `amount` is Paddle's `details.line_items[].totals.total`, the paid total after discount and tax. Its optional `breakdown` carries that line's `subtotal`, `discount` and `tax`. Paddle's subtotal is before discount and tax and, for a tax-inclusive price, already excludes the included tax: a 10.00 inclusive price at 10% is subtotal 9.09 plus tax 0.91, while the same price with tax on top is subtotal 10.00 plus tax 1.00. A consumer comparing a line with its own price therefore uses the subtotal for a price with tax on top and the subtotal plus tax for an inclusive one. Both checks assume `discount` is 0; a discounted line may not add up to the undiscounted price, so compare it with the discounted price instead. A split Paddle did not report is omitted rather than holding the line.

Decoder 5 reads `subscription_update` charges. A line may have a negative quantity, the credit for a removed item; its totals and split must then be zero or negative, while every other line stays non-negative. A prorated line carries `prorationTerms`, Paddle's `rate` string and the `billing_period` it prorated over, from the line or else its item. Core completes such a charge only for a plan change it dispatched on the same subscription; the charge line's subtotal is the prorated target price before tax, which a consumer compares with its own price times the rate. Paddle may instead credit the unused part of the old price as a `credit` adjustment against the transaction that paid for it. The adjustment's own `type` is `full` or `partial`; its items carry `type: proration`, which reaches the consumer as the allocation `type`. Such an adjustment is the plan change credit, not a refund.

`readEventPage` returns a mapped page or an explicit coverage gap. Keep the full fixed query, epoch, and durable `after` cursor. Commit every returned input and the last event ID atomically in the payment owner. Every call creates a fresh public SDK collection from that cursor. A mapper exception, empty nonterminal page, invalid identity, or nonprogressing order leaves a gap and does not authorize checkpoint advancement. Short pages do not imply exhaustion; use the SDK's public `hasMore`.

`readAdjustmentPage` scans adjustments for a completed transaction with the same public page/cursor semantics. Adjustment identity, action/status/type, allocation identity, original transaction-line reference, and signed exact totals remain distinct. Reversed originals and separate reverse adjustments are not automatically netted into credit effects.

API event retention, exclusive `from`/`to` bounds, live-list visibility, and SDK mapping loss limit reconciliation. Overlap windows and deduplicate; do not claim full history from one exhausted page/window or recover original poison events that the SDK never returned. Unknown observations cannot produce commercial completion.

## Qualification

`test/sdk-contract.test.ts` uses the official undici `install()` and `MockAgent` inside an isolated Node test process, with all network connections disabled, synthetic API-schema fixtures, and no account credentials. Installation keeps the fetch implementation and its test Dispatcher API consistent across Node24's bundled undici7 and Node26's bundled undici8. The harness first proves that both an unmatched Paddle path and an unapproved origin fail with the mock's explicit no-match error, with a bounded abort fallback. It restores the previous dispatcher and every installed global property descriptor on cleanup. Calls still traverse the actual SDK's request serializer, public resources, response/entity constructors, collection mapping, API errors, and signature verifier. Provider account behavior and payment collection require a separate sandbox gate.

Sources: [SDK libraries and retries](https://developer.paddle.com/sdks/libraries/), [versioning](https://developer.paddle.com/api-reference/about/versioning/), [cancellation](https://developer.paddle.com/api-reference/subscriptions/cancel-subscription/), [update subscription](https://developer.paddle.com/api-reference/subscriptions/update-subscription/), [proration](https://developer.paddle.com/concepts/subscriptions/proration/), [upgrade or downgrade](https://developer.paddle.com/build/subscriptions/replace-products-prices-upgrade-downgrade/), [payment update](https://developer.paddle.com/api-reference/subscriptions/get-subscription-update-payment-method-transaction/), [portal scope](https://developer.paddle.com/api-reference/customer-portals/create-customer-portal-session/), [signature verification](https://developer.paddle.com/webhooks/about/signature-verification/), [events](https://developer.paddle.com/api-reference/events/list-events/), [error reference](https://developer.paddle.com/errors/). The inspected published SDK and source audit are recorded in the implementation plan.
