import type { PaymentScope } from "@agent-teams/payments-core";

/** A NOWPayments account environment; it always equals the environment of the provider's scope. */
export type NowPaymentsEnvironment = PaymentScope["environment"];

/** NowPaymentsEnvironmentProfile holds everything that differs between the two account environments. */
export type NowPaymentsEnvironmentProfile = Readonly<{
  /** Documented API base. Factories select it by their fixed environment; callers never pass a URL. */
  apiBase: string;
  /** Whether a factory may accept the sandbox's simulated zero collection. */
  simulatedCollection: boolean;
  /** Decoder version of the receipts; it is part of their identity, so it never changes in place. */
  decoderVersion: string;
}>;

/** nowPaymentsEnvironments is the only place an API origin is written down. The sandbox and
 * production factories each read their own entry and the scope must name the same environment,
 * so no configuration value can point a factory at the other origin. Which account a key belongs
 * to is the consumer's responsibility: keep separate secrets for each environment. */
export const nowPaymentsEnvironments: Readonly<
  Record<NowPaymentsEnvironment, NowPaymentsEnvironmentProfile>
> = Object.freeze({
  sandbox: Object.freeze({
    apiBase: "https://api-sandbox.nowpayments.io/v1",
    simulatedCollection: true,
    // Historical name kept so existing sandbox receipt identities stay the same.
    decoderVersion: "nowpayments-direct-synthetic-v1",
  }),
  production: Object.freeze({
    apiBase: "https://api.nowpayments.io/v1",
    simulatedCollection: false,
    decoderVersion: "nowpayments-direct-v1",
  }),
});

/** environmentProfile returns the profile of a known environment and refuses any other value. */
export function environmentProfile(environment: unknown): NowPaymentsEnvironmentProfile {
  if (environment !== "sandbox" && environment !== "production") {
    throw new Error("Unknown NOWPayments environment");
  }
  return nowPaymentsEnvironments[environment];
}
