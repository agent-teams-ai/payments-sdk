import { assertScope, digest, assertIdentifier } from "@agent-teams/payments-core";
import type {
  CheckoutReady,
  PaymentScope,
  TransactionObservation,
  VerifiedInput,
} from "@agent-teams/payments-core";
import type { PaymentProvider, ProviderResult } from "@agent-teams/payments-core/provider";
import {
  createSandboxDirectPayment,
  createSyntheticDirectPayment,
  readSandboxPayment,
} from "./api-client.js";
import type { SandboxReceipt } from "./api-client.js";
import type { DirectCollectionPolicy } from "./observation-mapper.js";
import {
  compatibleDirectNetwork,
  decimal,
  directAsset,
  directReceipt,
  maxUnderpaymentToleranceBps,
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
  /** Accepted crypto shortfall in basis points of the quoted amount; defaults to 0. */
  underpaymentToleranceBps?: number;
}>;

export type NowPaymentsSandboxOptions = Readonly<{
  scope: PaymentScope;
  /** Real merchant sandbox API key; no production origin or credential is accepted. */
  apiKey: string;
  ipnCallbackUrl: string;
  /** The buyer pays the NOWPayments fee on top of the quote unless this is set to false. */
  feePaidByUser?: boolean;
  /**
   * Accepted crypto shortfall in basis points of the quoted amount, from 0 (the default)
   * through 500. A `finished` or `partially_paid` payment that received at least the quoted
   * amount minus this share completes the full quote; a shorter one is held for an operator.
   */
  underpaymentToleranceBps?: number;
  /**
   * Sandbox only: treat a `finished` payment that the sandbox reports with zero collected
   * value as the full fixed quote. The NOWPayments sandbox simulates completion without a
   * deposit and reports `actually_paid` 0. Partial or non-zero mismatched amounts stay held.
   */
  simulatedSandboxCollection?: boolean;
  webhook: Readonly<{ endpointId: string; secret: string }>;
  /** Tests inject a bounded transport; deployments use the built-in fetch by default. */
  transport?: typeof fetch;
}>;

export type NowPaymentsProvider = PaymentProvider &
  Readonly<{
    verifyWebhook: (bytes: Uint8Array, signature: string) => ProviderResult<VerifiedInput>;
  }>;

type CheckoutCommand = Parameters<PaymentProvider["createCheckout"]>[0];

type ProviderComposition = Readonly<{
  scope: PaymentScope;
  transport: typeof fetch;
  connection: Readonly<{ base: string; apiKey: string; merchantScope: string }>;
  webhook: Readonly<{ endpointId: string; secret: string }>;
  collection: DirectCollectionPolicy;
  createPayment: (orderId: string, priceUsd: string) => Promise<SandboxReceipt>;
}>;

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

/** composeProvider is shared by the synthetic fixture and the real, fixed-origin sandbox adapter. */
function composeProvider(options: ProviderComposition): NowPaymentsProvider {
  const scope = Object.freeze({ ...options.scope });
  const webhook = Object.freeze({ ...options.webhook });
  const readTransactionInput = async (
    transactionRef: string,
  ): Promise<ProviderResult<VerifiedInput>> => {
    try {
      const receipt = await readSandboxPayment(
        { ...options.connection, paymentId: transactionRef },
        options.transport,
      );
      if (receipt.httpStatus !== 200) {
        return { kind: "rejected", code: "unavailable" };
      }
      const input = directReceipt(
        scope,
        receipt.body,
        { kind: "authenticated_api", query: { transactionRef } },
        options.collection,
      );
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
        const receipt = await options.createPayment(input.intentId, priceUsd);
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
          value: directReceipt(
            scope,
            bytes,
            {
              kind: "verified_webhook",
              verification: {
                verifiedAt: new Date().toISOString(),
                endpointId: webhook.endpointId,
                rawBodyDigest: verified.bodySha256,
              },
            },
            options.collection,
          ),
        };
      } catch {
        return { kind: "rejected", code: "validation" };
      }
    },
  };
}

/** collectionPolicy validates the optional collection settings shared by both factories. */
function collectionPolicy(
  underpaymentToleranceBps: unknown,
  simulatedSandboxCollection?: unknown,
): DirectCollectionPolicy {
  const tolerance = underpaymentToleranceBps ?? 0;
  if (
    !Number.isSafeInteger(tolerance) ||
    (tolerance as number) < 0 ||
    (tolerance as number) > maxUnderpaymentToleranceBps ||
    (simulatedSandboxCollection !== undefined && typeof simulatedSandboxCollection !== "boolean")
  ) {
    throw new TypeError("Invalid NOWPayments collection policy");
  }
  return Object.freeze({
    underpaymentToleranceBps: tolerance as number,
    simulatedSandboxCollection: simulatedSandboxCollection === true,
  });
}

/** createNowPaymentsProvider composes only an explicit synthetic test transport and synthetic credential. */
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
  const collection = collectionPolicy(options.underpaymentToleranceBps);
  const scope = Object.freeze({ ...options.scope });
  const connection = {
    base: "https://api-sandbox.nowpayments.io/v1",
    apiKey: options.apiKey,
    merchantScope: "a0-" + digest(scope).slice(0, 32),
  };
  return composeProvider({
    scope,
    transport: options.transport,
    connection,
    webhook: options.webhook,
    collection,
    createPayment: (orderId, priceUsd) =>
      createSyntheticDirectPayment(
        { ...connection, orderId, priceUsd, asset: directAsset },
        options.transport,
      ),
  });
}

function validateIpnCallbackUrl(value: string): string {
  const callback = new URL(value);
  if (
    callback.protocol !== "https:" ||
    callback.username !== "" ||
    callback.password !== "" ||
    callback.pathname !== "/webhooks/nowpayments" ||
    callback.search !== "" ||
    callback.hash !== ""
  ) {
    throw new TypeError("NOWPayments sandbox requires its owned HTTPS webhook endpoint");
  }
  return callback.toString();
}

/** createNowPaymentsSandboxProvider uses the documented direct-payment API at the fixed sandbox origin only. */
export function createNowPaymentsSandboxProvider(
  options: NowPaymentsSandboxOptions,
): NowPaymentsProvider {
  assertScope(options.scope);
  assertIdentifier(options.webhook.endpointId);
  if (
    options.scope.provider !== "nowpayments" ||
    options.scope.environment !== "sandbox" ||
    typeof options.apiKey !== "string" ||
    options.apiKey.trim() === "" ||
    options.apiKey.trim() !== options.apiKey ||
    options.apiKey.length > 4096 ||
    (options.feePaidByUser !== undefined && typeof options.feePaidByUser !== "boolean") ||
    /[\r\n]/u.test(options.apiKey) ||
    options.webhook.secret.trim() === "" ||
    /[\r\n]/u.test(options.webhook.secret) ||
    options.webhook.secret.length > 4096 ||
    !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u.test(options.scope.paymentAccountId)
  ) {
    throw new TypeError("Explicit NOWPayments merchant sandbox configuration required");
  }
  const collection = collectionPolicy(
    options.underpaymentToleranceBps,
    options.simulatedSandboxCollection,
  );
  const ipnCallbackUrl = validateIpnCallbackUrl(options.ipnCallbackUrl);
  const transport = options.transport ?? fetch;
  const scope = Object.freeze({ ...options.scope });
  const connection = {
    base: "https://api-sandbox.nowpayments.io/v1",
    apiKey: options.apiKey,
    merchantScope: scope.paymentAccountId,
  };
  return composeProvider({
    scope,
    transport,
    connection,
    webhook: options.webhook,
    collection,
    createPayment: (orderId, priceUsd) =>
      createSandboxDirectPayment(
        {
          ...connection,
          orderId,
          priceUsd,
          asset: directAsset,
          callbackUrl: ipnCallbackUrl,
          feePaidByUser: options.feePaidByUser ?? true,
        },
        transport,
      ),
  });
}
