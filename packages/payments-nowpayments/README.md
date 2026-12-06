# NOWPayments integration candidate

Private sandbox-only workspace package. It owns bounded HTTP acquisition, raw receipt custody, exact number/ID inspection and a narrow offline IPN candidate. The A0 CLI uses the same implementation. No dependencies on Paddle, GetTok, a database or framework.

The package does not yet implement PaymentProvider, emit VerifiedInput or completion facts, decide payment finality, issue allowance, or contact production. Actual provider evidence must qualify the neutral Core contract changes before the payment adapter is admitted. No publication is authorized.

See [A0 qualification and agent handoff](../../docs/qualification/nowpayments-sandbox-a0.md). Build with `pnpm build`; run `pnpm test:nowpayments`.
