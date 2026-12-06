import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  captureSandboxInvoicePayments,
  captureSandboxPayment,
  createSandboxCase,
  maxSandboxBodyBytes,
  verifySandboxIpn,
  type SandboxCase,
  type SandboxCreate,
} from "@agent-teams/payments-nowpayments";

async function readIpnFixture(path: string): Promise<Uint8Array> {
  const metadata = await stat(path);
  if (!metadata.isFile() || metadata.size > maxSandboxBodyBytes) {
    throw new Error("Expected a bounded local sandbox IPN fixture");
  }
  return readFile(path);
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    const connection = {
      base: process.env["NOWPAYMENTS_SANDBOX_BASE"] ?? "",
      apiKey: process.env["NOWPAYMENTS_SANDBOX_API_KEY"] ?? "",
      merchantScope: process.env["NOWPAYMENTS_SANDBOX_SCOPE"] ?? "",
    };
    const operation = process.env["NOWPAYMENTS_SANDBOX_OPERATION"] ?? "read";
    if (operation === "ipn") {
      const result = verifySandboxIpn(
        await readIpnFixture(process.env["NOWPAYMENTS_SANDBOX_IPN_BODY_FILE"] ?? ""),
        process.env["NOWPAYMENTS_SANDBOX_IPN_SIGNATURE"] ?? "",
        process.env["NOWPAYMENTS_SANDBOX_IPN_SECRET"] ?? "",
      );
      console.log(JSON.stringify(result, null, 2));
      if (!result.signatureMatched) {
        process.exitCode = 1;
      }
    } else {
      const report =
        operation === "read"
          ? await captureSandboxPayment({
              ...connection,
              paymentId: process.env["NOWPAYMENTS_SANDBOX_PAYMENT_ID"] ?? "",
            })
          : operation === "list"
            ? await captureSandboxInvoicePayments({
                ...connection,
                invoiceId: process.env["NOWPAYMENTS_SANDBOX_INVOICE_ID"] ?? "",
                page: Number(process.env["NOWPAYMENTS_SANDBOX_PAGE"] ?? "0"),
                limit: Number(process.env["NOWPAYMENTS_SANDBOX_LIMIT"] ?? "10"),
                bearerToken: process.env["NOWPAYMENTS_SANDBOX_BEARER_TOKEN"] ?? "",
              })
            : await createSandboxCase({
                ...connection,
                operation: operation as SandboxCreate["operation"],
                orderId: process.env["NOWPAYMENTS_SANDBOX_ORDER_ID"] ?? "",
                priceUsd: Number(process.env["NOWPAYMENTS_SANDBOX_PRICE_USD"] ?? ""),
                payCurrency: process.env["NOWPAYMENTS_SANDBOX_PAY_CURRENCY"] ?? "",
                ...(process.env["NOWPAYMENTS_SANDBOX_CASE"] === undefined
                  ? {}
                  : { scenario: process.env["NOWPAYMENTS_SANDBOX_CASE"] as SandboxCase }),
                ...(process.env["NOWPAYMENTS_SANDBOX_CALLBACK_URL"] === undefined
                  ? {}
                  : { callbackUrl: process.env["NOWPAYMENTS_SANDBOX_CALLBACK_URL"] }),
              });
      console.log(JSON.stringify(report, null, 2));
      if (report.httpStatus < 200 || report.httpStatus >= 300) {
        process.exitCode = 1;
      }
    }
  } catch {
    // No raw error, response, credential, or authorization header in logs.
    console.error(
      "Sandbox evidence capture failed; no qualification recorded. Never retry an unknown POST automatically.",
    );
    process.exitCode = 1;
  }
}
