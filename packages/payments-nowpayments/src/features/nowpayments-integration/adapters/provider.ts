import { assertScope, digest, assertIdentifier } from "@agent-teams/payments-core";
import type {
  CheckoutReady,
  PaymentScope,
  TransactionObservation,
  VerifiedInput,
} from "@agent-teams/payments-core";
import type { PaymentProvider, ProviderResult } from "@agent-teams/payments-core/provider";
import { createSyntheticDirectPayment, readSandboxPayment } from "./api-client.js";
import {
  compatibleDirectNetwork,
  decimal,
  directAsset,
  directReceipt,
  usd,
  usdPrice,
  wireId,
} from "./observation-mapper.js";
import { parseExactObject } from "./receipt.js";
import { verifySandboxIpn } from "./webhook.js";

export type NowPaymentsSyntheticOptions = Readonly<{
  scope: PaymentScope;
  /** Explicit synthetic transport only; external provider qualification is separate. */
  transport: typeof fetch;
  apiKey: string;
  webhook: Readonly<{ endpointId: string; secret: string }>;
}>;

export type NowPaymentsProvider = PaymentProvider &
  Readonly<{
    verifyWebhook: (bytes: Uint8Array, signature: string) => ProviderResult<VerifiedInput>;
  }>;

type CheckoutCommand = Parameters<PaymentProvider["createCheckout"]>[0];

function checkoutResult(
  input: CheckoutCommand,
  payload: Record<string, unknown>,
): ProviderResult<CheckoutReady> {
  const transactionRef = wireId(payload["payment_id"]);
  const amount = decimal(payload["pay_amount"]);
  const address = payload["pay_address"];
  const price = usd(payload["price_amount"]);
  if (
    transactionRef === undefined ||
    wireId(payload["order_id"]) !== input.intentId ||
    price === undefined ||
    price.minorUnits !== input.offer.fixedQuote?.amount.minorUnits ||
    payload["price_currency"] !== "usd" ||
    payload["pay_currency"] !== directAsset ||
    !compatibleDirectNetwork(payload) ||
    payload["payment_status"] !== "waiting" ||
    amount === undefined ||
    amount === "0" ||
    typeof address !== "string" ||
    !/^[A-Za-z0-9]{8,256}$/u.test(address)
  ) {
    return { kind: "outcome_unknown" };
  }
  return {
    kind: "succeeded",
    value: {
      intentId: input.intentId,
      transactionRef,
      checkout: { transfer: { address, asset: directAsset, amount } },
    },
  };
}

export function createNowPaymentsProvider(
  options: NowPaymentsSyntheticOptions,
): NowPaymentsProvider {
  assertScope(options.scope);
  assertIdentifier(options.webhook.endpointId);
  if (
    options.scope.provider !== "nowpayments" ||
    options.scope.environment !== "sandbox" ||
    !/^synthetic-[A-Za-z0-9_-]{1,100}$/u.test(options.apiKey) ||
    options.webhook.secret.trim() === "" ||
    typeof options.transport !== "function"
  ) {
    throw new TypeError("Explicit synthetic NOWPayments sandbox configuration required");
  }
  const scope = Object.freeze({ ...options.scope });
  const { transport, apiKey } = options;
  const webhook = Object.freeze({ ...options.webhook });
  const connection = {
    base: "https://api-sandbox.nowpayments.io/v1",
    apiKey,
    merchantScope: `a0-${digest(scope).slice(0, 32)}`,
  };
  const readTransactionInput = async (
    transactionRef: string,
  ): Promise<ProviderResult<VerifiedInput>> => {
    try {
      const receipt = await readSandboxPayment(
        { ...connection, paymentId: transactionRef },
        transport,
      );
      if (receipt.httpStatus !== 200) {
        return { kind: "rejected", code: "unavailable" };
      }
      const input = directReceipt(scope, receipt.body, {
        kind: "authenticated_api",
        query: { transactionRef },
      });
      const matchesRequestedTransaction =
        (input.observation.kind === "transaction" &&
          input.observation.transactionRef === transactionRef) ||
        (input.observation.kind === "unsupported" &&
          input.observation.transactionRef === transactionRef &&
          input.adverseTransactionRef === transactionRef);
      if (!matchesRequestedTransaction) {
        return { kind: "rejected", code: "ownership_mismatch" };
      }
      return { kind: "succeeded", value: input };
    } catch {
      return { kind: "rejected", code: "unclassified_external_state" };
    }
  };
  return {
    scope,
    capabilities: {
      checkout: true,
      transactionRead: true,
      subscriptionRead: false,
      fixedQuote: true,
      cancellation: [],
      paymentUpdate: false,
      customerManagement: false,
    },
    async createCheckout(input) {
      const quote = input.offer.fixedQuote;
      if (
        input.offer.applicationId !== scope.applicationId ||
        input.offer.profile !== "one_time" ||
        input.offer.lines.length !== 0 ||
        input.offer.allowZeroTotal ||
        quote === undefined ||
        quote.amount.currency !== input.offer.currency
      ) {
        return { kind: "rejected", code: "catalog_mismatch" };
      }
      let priceUsd: string;
      try {
        priceUsd = usdPrice(quote.amount);
        assertIdentifier(input.intentId);
      } catch {
        return { kind: "rejected", code: "validation" };
      }
      try {
        const receipt = await createSyntheticDirectPayment(
          { ...connection, orderId: input.intentId, priceUsd, asset: directAsset },
          transport,
        );
        return receipt.httpStatus >= 200 && receipt.httpStatus < 300
          ? checkoutResult(input, parseExactObject(receipt.body, false))
          : { kind: "outcome_unknown" };
      } catch {
        return { kind: "outcome_unknown" };
      }
    },
    readTransactionInput,
    async readTransaction(transactionRef): Promise<ProviderResult<TransactionObservation>> {
      const result = await readTransactionInput(transactionRef);
      if (result.kind !== "succeeded") {
        return result;
      }
      return result.value.observation.kind === "transaction"
        ? { kind: "succeeded", value: result.value.observation }
        : { kind: "rejected", code: "unclassified_external_state" };
    },
    verifyWebhook(bytes, signature) {
      try {
        const verified = verifySandboxIpn(bytes, signature, webhook.secret);
        if (!verified.signatureMatched) {
          return { kind: "rejected", code: "permission_denied" };
        }
        return {
          kind: "succeeded",
          value: directReceipt(scope, bytes, {
            kind: "verified_webhook",
            verification: {
              verifiedAt: new Date().toISOString(),
              endpointId: webhook.endpointId,
              rawBodyDigest: verified.bodySha256,
            },
          }),
        };
      } catch {
        return { kind: "rejected", code: "validation" };
      }
    },
  };
}
