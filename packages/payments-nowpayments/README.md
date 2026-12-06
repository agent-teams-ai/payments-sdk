# NOWPayments synthetic provider

Private workspace candidate. Uses the public Payments Core provider port; no Paddle, GetTok, ORM or framework dependencies. Bounded shared HTTP acquisition, exact receipt custody and one-time fixed USD quote. Direct-payment fixture only; never treats an invoice as a transaction. The USDTTRC20 ticker denotes Tron ([provider network guidance](https://nowpayments.io/blog/why-using-the-correct-network-when-sending-cryptocurrency-is-important)); a separately reported network must agree with TRX. Contradictory amounts or network in a signed callback remain held. Transfer instructions require a waiting checkout.

`createNowPaymentsProvider` requires sandbox scope, explicit injected synthetic transport, synthetic credential and endpoint-bound IPN secret. Production is rejected. Existing Core owns intent/dispatch, T1/T2, dedupe and recovery; a verified webhook cannot complete a fixed quote until authenticated read evidence proves the exact collection. Local quote/benefit slot is separate from provider observations. No grant owner lives here.

`pnpm test:nowpayments` runs the public facade tests. Existing packed-consumer checks install the candidate and matching Core archives. External actual A0 remains unqualified; see [handoff](../../docs/qualification/nowpayments-sandbox-a0.md).
