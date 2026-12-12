import {
  createSandboxPaymentCase,
  readSandboxInvoicePayments,
  readSandboxPayment,
  type SandboxCreate,
  type SandboxList,
  type SandboxRead,
  type SandboxReceipt,
} from "./api-client.js";
import { rawSha256 } from "@agent-teams/payments-core";
import { fieldsFrom, listFieldsFrom, parseExactObject } from "./receipt.js";

// Redacted qualification reports are deliberately not Core payment evidence.
function report<T extends object>(
  receipt: SandboxReceipt,
  secrets: readonly string[],
  project: (payload: Record<string, unknown>) => T,
) {
  const { body, ...metadata } = receipt;
  const base = {
    ...metadata,
    environment: "sandbox" as const,
    qualification: "NOT_QUALIFIED" as const,
    responseSha256: rawSha256(body),
  };
  const result =
    receipt.httpStatus >= 200 && receipt.httpStatus < 300
      ? { ...base, ...project(parseExactObject(body, false)), observationAvailable: true as const }
      : { ...base, observationAvailable: false as const };
  const serialized = JSON.stringify(result);
  if (secrets.some((secret) => serialized.includes(secret))) {
    throw new Error("Credential appeared in report");
  }
  return result;
}

const paymentFields = (payload: Record<string, unknown>) => ({ fields: fieldsFrom(payload) });

export async function captureSandboxPayment(input: SandboxRead, transport: typeof fetch = fetch) {
  const key = input.apiKey;
  return report(await readSandboxPayment(input, transport), [key], paymentFields);
}

export async function createSandboxCase(input: SandboxCreate, transport: typeof fetch = fetch) {
  const key = input.apiKey;
  return report(await createSandboxPaymentCase(input, transport), [key], paymentFields);
}

export async function captureSandboxInvoicePayments(
  input: SandboxList,
  transport: typeof fetch = fetch,
) {
  const { apiKey, bearerToken, limit } = input;
  return report(
    await readSandboxInvoicePayments(input, transport),
    [apiKey, bearerToken],
    (payload) => listFieldsFrom(payload, limit),
  );
}
