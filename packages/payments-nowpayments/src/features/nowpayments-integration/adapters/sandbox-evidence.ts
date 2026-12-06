import {
  createSandboxPaymentCase,
  readSandboxPayment,
  type SandboxCreate,
  type SandboxRead,
  type SandboxReceipt,
} from "./api-client.js";
import { digest, fieldsFrom, parseExactObject } from "./receipt.js";

// Redacted qualification reports are deliberately not Core payment evidence.
function report(receipt: SandboxReceipt, apiKey: string) {
  const { body, ...metadata } = receipt;
  const base = {
    ...metadata,
    environment: "sandbox" as const,
    qualification: "NOT_QUALIFIED" as const,
    responseSha256: digest(body),
  };
  const result =
    receipt.httpStatus >= 200 && receipt.httpStatus < 300
      ? { ...base, fields: fieldsFrom(parseExactObject(body, false)) }
      : base;
  if (JSON.stringify(result).includes(apiKey)) {
    throw new Error("Credential appeared in report");
  }
  return result;
}

export async function captureSandboxPayment(input: SandboxRead, transport: typeof fetch = fetch) {
  const key = input.apiKey;
  return report(await readSandboxPayment(input, transport), key);
}

export async function createSandboxCase(input: SandboxCreate, transport: typeof fetch = fetch) {
  const key = input.apiKey;
  return report(await createSandboxPaymentCase(input, transport), key);
}
