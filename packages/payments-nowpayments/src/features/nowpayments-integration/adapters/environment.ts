import type { PaymentScope } from "@agent-teams/payments-core";

/** A NOWPayments account environment; it always equals the environment of the provider's scope. */
export type NowPaymentsEnvironment = PaymentScope["environment"];

/** NowPaymentsEnvironmentProfile holds everything that differs between the two account environments. */
export type NowPaymentsEnvironmentProfile = Readonly<{
  /** Documented API base. Factories select it by their fixed environment; callers never pass a URL. */
  apiBase: string;
  /** Whether a factory may accept the sandbox's simulated zero collection. */
  simulatedCollection: boolean;
}>;

/** nowPaymentsEnvironments is the only place an API origin is written down. The sandbox and
 * production factories each read their own entry, so a sandbox key never reaches the production
 * API, a production key never reaches the sandbox, and no configuration value can redirect either. */
export const nowPaymentsEnvironments: Readonly<
  Record<NowPaymentsEnvironment, NowPaymentsEnvironmentProfile>
> = Object.freeze({
  sandbox: Object.freeze({
    apiBase: "https://api-sandbox.nowpayments.io/v1",
    simulatedCollection: true,
  }),
  production: Object.freeze({
    apiBase: "https://api.nowpayments.io/v1",
    simulatedCollection: false,
  }),
});

/** environmentProfile returns the profile of a known environment and refuses any other value. */
export function environmentProfile(environment: unknown): NowPaymentsEnvironmentProfile {
  if (environment !== "sandbox" && environment !== "production") {
    throw new Error("Unknown NOWPayments environment");
  }
  return nowPaymentsEnvironments[environment];
}
