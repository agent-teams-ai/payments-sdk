# NOWPayments private provider candidate

Private workspace candidate. Uses the public Payments Core provider port; no Paddle, GetTok, ORM or framework dependencies. Bounded shared HTTP acquisition, exact receipt custody and one-time fixed USD quote. It provides a synthetic fixture factory and a separate direct-payment sandbox factory pinned to the documented sandbox origin; neither can select production. It never treats an invoice as a transaction. The USDTTRC20 ticker denotes Tron ([provider network guidance](https://nowpayments.io/blog/why-using-the-correct-network-when-sending-cryptocurrency-is-important)); a separately reported network must agree with TRX. A signed notification or authenticated API read reporting a partial, failed, expired, refunded, unrecognized or contradictory payment remains held across later positive API reads. An API read never grants unless it independently proves the quoted collection: see the paid-value rule below. Transfer instructions require a waiting checkout.

`createNowPaymentsProvider` requires an explicit synthetic transport and credential. `createNowPaymentsSandboxProvider` requires a merchant sandbox API key, an owned HTTPS `/webhooks/nowpayments` callback, a sandbox scope and optional `feePaidByUser` (default `true`, the buyer pays the NOWPayments fee on top of the quote) and `underpaymentToleranceBps` (default 0); it has no configurable API origin and rejects production scope. Both keep provider-specific credentials out of Desktop and GetTok. Existing Core owns intent/dispatch, T1/T2, dedupe and recovery; a verified webhook cannot complete a fixed quote until authenticated read evidence proves the quoted collection. Local quote/benefit slot is separate from provider observations. No grant owner lives here.

## Paid-value rule

A fixed-rate payment is created for `price_amount` USD at a frozen crypto amount `pay_amount`. The authenticated read completes that USD quote when it reports the same order and payment, `price_currency` usd with the quoted price, `pay_currency` usdttrc20 and enough crypto received:

| Authenticated read | Result | Receipt `apiProfile` | Operator follow-up |
| --- | --- | --- | --- |
| `finished`, `actually_paid` equals `pay_amount` | Completes the quote | `nowpayments-direct-quoted-v1` | None |
| `finished`, `actually_paid` above `pay_amount` | Completes the quote; the surplus is not credited | `nowpayments-direct-quoted-overpaid-v1` | Review the surplus in the provider dashboard |
| `finished` or `partially_paid`, shortfall within `underpaymentToleranceBps` | Completes the quote | `nowpayments-direct-quoted-underpaid-tolerated-v1` | Review the shortfall |
| `finished` or `partially_paid`, shorter than the tolerance | Held as adverse evidence; a later read cannot clear it | `nowpayments-direct-quoted-v1` (the profile only names the rule; the receipt is adverse) | Decide manually: refund, top-up or manual grant |
| `expired` with `actually_paid` exactly 0 | Held as adverse evidence, marked `adverseUnfunded`; the transaction publishes `unfunded_terminal` | `nowpayments-direct-expired-unpaid-v1` | None; the consumer can release the order. Any later notification or read of the payment, such as an in-flight late deposit, withdraws the flag for good |
| `failed`, `refunded`, `expired` with funds or without `actually_paid`, wrong asset or network | Held as adverse evidence | One of the quoted profiles above (adverse receipt) | Release or refund manually |
| Sandbox `finished` with `actually_paid` 0, factory opted into `simulatedSandboxCollection` | Completes the quote | `nowpayments-direct-sandbox-simulated-v1` | Sandbox only; the consumer must opt in separately |

A signed IPN is accepted only when each number lexeme denotes exactly the value its signature covers. The provider signs Node's number form, so a re-encoded amount such as `13.0311469999999999999` would keep a genuine signature while changing the exact amount; it is refused.

`actually_paid_at_fiat` is never used. The authenticated GET does not return it, and the provider's documented IPN example and every observed sandbox IPN report 0 for a `finished` payment. It is a valuation at an unspecified rate, not proof of the quoted price. Net `outcome_amount` is not used either. The collection policy is part of the receipt identity, so changing the tolerance or the sandbox simulation creates a new evaluation instead of reusing an earlier receipt. A stricter tolerance can therefore hold an already completed payment for review on its next read; it never revokes the completion.

Gate decisions on the published flags (`pending_adverse`, `unfunded_terminal`) and the payment scope, not on `apiProfile` alone: adverse receipts can carry the plain quoted profile.

Trust assumption: `pay_amount` is taken from the same authenticated read and is not compared with the amount the checkout returned. The rule relies on the provider keeping the fixed-rate `pay_amount` of the payment. This is only observed against the sandbox; production stays unqualified until a real payment confirms it and the owner approves a production profile.

`pnpm test:nowpayments` runs the public facade tests. Existing packed-consumer checks install the candidate and matching Core archives. The quality check retains that exact tested pair in `.artifacts/nowpayments-candidate/` with both SHA-256 digests in its qualification report. The existing CI artifact carries this private consumer handoff separately from the four release archives; it is not publication or permission to activate external payments. External actual A0 remains unqualified; see [handoff](../../docs/qualification/nowpayments-sandbox-a0.md).
