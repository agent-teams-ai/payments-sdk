import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { createPayments, type OfferSnapshot, type PaymentScope } from "@agent-teams/payments-core";
import { MemoryPaymentStore } from "@agent-teams/payments-core/testing";
import test from "node:test";
import {
  captureSandboxInvoicePayments,
  captureSandboxPayment,
  createSandboxCase,
  createNowPaymentsProvider,
  createNowPaymentsSandboxProvider,
  readSandboxInvoicePayments,
  readSandboxPayment,
  verifySandboxIpn,
} from "../../../src/index.ts";

const unexpected: typeof fetch = async () => assert.fail("Unexpected network call");

const input = {
  base: "https://api-sandbox.nowpayments.io/v1",
  apiKey: "synthetic-key-not-for-publication",
  paymentId: "9007199254740993",
  merchantScope: "a0-test",
};

void test("sandbox GET captures exact numeric lexemes without granting or logging credentials", async () => {
  const raw =
    '{"payment_id":9007199254740993,"invoice_id":"42","payment_status":"finished","price_amount":10.00,"actually_paid":9.999999999999999999,"actually_paid_at_fiat":null,"order_id":"synthetic-order","pay_address":"PRIVATE","api_key":"synthetic-key-not-for-publication"}';
  let calls = 0;
  const report = await captureSandboxPayment(input, async (url, options) => {
    calls += 1;
    assert.equal(url, `${input.base}/payment/${input.paymentId}`);
    assert.ok(options);
    assert.equal(options.method, "GET");
    assert.equal(options.redirect, "error");
    assert.equal(new Headers(options.headers).get("x-api-key"), input.apiKey);
    assert.ok(options.signal);
    return new Response(raw, { status: 200 });
  });
  assert.equal(calls, 1);
  assert.equal(report.qualification, "NOT_QUALIFIED");
  assert.equal(report.responseSha256, createHash("sha256").update(raw).digest("hex"));
  assert.ok(report.observationAvailable);
  assert.deepEqual(report.fields["payment_id"], { kind: "number", value: "9007199254740993" });
  assert.deepEqual(report.fields["invoice_id"], { kind: "string", value: "42" });
  assert.deepEqual(report.fields["price_amount"], { kind: "number", value: "10.00" });
  assert.deepEqual(report.fields["actually_paid"], {
    kind: "number",
    value: "9.999999999999999999",
  });
  assert.deepEqual(report.fields["actually_paid_at_fiat"], { kind: "null" });
  assert.deepEqual(report.fields["outcome_amount"], { kind: "missing" });
  assert.deepEqual(report.fields["order_id"], {
    kind: "sha256",
    value: createHash("sha256").update("synthetic-order").digest("hex"),
  });
  const output = JSON.stringify(report);
  for (const forbidden of ["PRIVATE", "synthetic-order", input.apiKey]) {
    assert.equal(output.includes(forbidden), false);
  }
});

void test("invalid environment and path inputs fail before transport", async () => {
  for (const base of [
    "https://api.nowpayments.io/v1",
    "https://api.sandbox.nowpayments.io/v1",
    "http://api-sandbox.nowpayments.io/v1",
    "https://api-sandbox.nowpayments.io.evil.example/v1",
    "https://api-sandbox.nowpayments.io/v1/",
  ]) {
    await assert.rejects(captureSandboxPayment({ ...input, base }, unexpected), /Sandbox origin/u);
  }
  await assert.rejects(
    captureSandboxPayment({ ...input, paymentId: "../invoice" }, unexpected),
    /Invalid payment ID/u,
  );
  await assert.rejects(
    captureSandboxPayment({ ...input, merchantScope: "customer@example.com" }, unexpected),
    /canonical merchant scope/u,
  );
  await assert.rejects(
    captureSandboxPayment({ ...input, apiKey: "" }, unexpected),
    /API key required/u,
  );
});

void test("HTTP errors remain unqualified and response bodies are not disclosed", async () => {
  let calls = 0;
  const report = await captureSandboxPayment(input, async () => {
    calls += 1;
    return new Response("PRIVATE", { status: 429 });
  });
  assert.equal(calls, 1);
  assert.equal(report.httpStatus, 429);
  assert.equal(report.qualification, "NOT_QUALIFIED");
  assert.equal("fields" in report, false);
  assert.equal(JSON.stringify(report).includes("PRIVATE"), false);
});

void test("invalid or oversized successful bodies do not become observations", async () => {
  for (const body of ["not JSON", "[]", "42", "null", "x".repeat(256 * 1024 + 1)]) {
    await assert.rejects(captureSandboxPayment(input, async () => new Response(body)));
  }
});

void test("credential echoed in an allowlisted field is never emitted", async () => {
  await assert.rejects(
    captureSandboxPayment(
      input,
      async () => new Response(JSON.stringify({ payment_status: input.apiKey })),
    ),
    /Credential appeared/u,
  );
});

const createInput = {
  base: input.base,
  apiKey: input.apiKey,
  merchantScope: input.merchantScope,
  operation: "payment" as const,
  orderId: "a0-case-1",
  priceUsd: 10,
  payCurrency: "usdttrc20",
  scenario: "partially_paid" as const,
};

void test("explicit sandbox payment sends one synthetic case and retains exact evidence", async () => {
  let calls = 0;
  const report = await createSandboxCase(createInput, async (url, options) => {
    calls += 1;
    assert.equal(url, `${input.base}/payment`);
    assert.ok(options);
    assert.equal(options.method, "POST");
    assert.equal(options.redirect, "error");
    assert.equal(new Headers(options.headers).get("content-type"), "application/json");
    assert.equal(
      options.body,
      '{"price_amount":10,"price_currency":"usd","pay_currency":"usdttrc20","order_id":"a0-case-1","case":"partially_paid"}',
    );
    return new Response('{"payment_id":9007199254740993,"payment_status":"partially_paid"}', {
      status: 201,
    });
  });
  assert.equal(calls, 1);
  assert.equal(report.qualification, "NOT_QUALIFIED");
  assert.ok(report.observationAvailable);
  assert.deepEqual(report.fields["payment_id"], { kind: "number", value: "9007199254740993" });
  assert.equal(JSON.stringify(report).includes(createInput.orderId), false);
});

void test("invoice creation preserves invoice identity, without a simulated payment claim", async () => {
  const { scenario: _scenario, ...invoiceInput } = createInput;
  const report = await createSandboxCase(
    { ...invoiceInput, operation: "invoice" },
    async (url, options) => {
      assert.equal(url, `${input.base}/invoice`);
      assert.ok(typeof options?.body === "string");
      assert.equal(options.body.includes('"case"'), false);
      return new Response(
        '{"id":42,"invoice_url":"https://sandbox.nowpayments.io/payment/?iid=42"}',
        { status: 201 },
      );
    },
  );
  assert.ok(report.observationAvailable);
  assert.deepEqual(report.fields["id"], { kind: "number", value: "42" });
  assert.deepEqual(report.fields["payment_id"], { kind: "missing" });
  assert.equal(report.qualification, "NOT_QUALIFIED");
});

void test("sandbox mutation refuses unsafe input and never retries an uncertain response", async () => {
  for (const invalid of [
    { ...createInput, base: "https://api.nowpayments.io/v1" },
    { ...createInput, orderId: "customer@example.com" },
    { ...createInput, priceUsd: 10.01 },
    { ...createInput, callbackUrl: "http://example.com" },
    { ...createInput, operation: "invoice" as const },
  ]) {
    await assert.rejects(createSandboxCase(invalid, unexpected));
  }
  let calls = 0;
  await assert.rejects(
    createSandboxCase(createInput, async () => {
      calls += 1;
      throw new Error("transport lost after dispatch");
    }),
  );
  assert.equal(calls, 1);
});

void test("API capture keeps exact root lexemes and rejects ambiguous root keys", async () => {
  const report = await captureSandboxPayment(
    input,
    async () => new Response('{"payment_id":42,"fee":{"amount":0.01},"memo":"{[]:}"}'),
  );
  assert.ok(report.observationAvailable);
  assert.deepEqual(report.fields["payment_id"], { kind: "number", value: "42" });
  assert.equal(report.qualification, "NOT_QUALIFIED");
  await assert.rejects(
    captureSandboxPayment(input, async () => new Response('{"price_amount":10,"price_amount":1}')),
    /Ambiguous/u,
  );
});

// Fixed HMAC and body digest calculated independently using Python hmac/hashlib.
const ipnSecret = "synthetic-ipn-secret";
const ipnBody = Buffer.from(
  '{"payment_status":"finished","note":"a:{[}]","price_amount":10,"payment_id":"p1"}',
);
const ipnSignature =
  "987692c56bdda9e7ddd427acab599e879c14bbe4dcc9d2ec0511fddc21d52dc48f6f0594231e9cf325a62695e8ecdb56c4e208e542813e1d65f0d424e8e06e0c";

void test("flat IPN matches the independently calculated vector, never qualifying payment", () => {
  assert.deepEqual(verifySandboxIpn(ipnBody, ipnSignature, ipnSecret), {
    qualification: "NOT_QUALIFIED",
    signatureMatched: true,
    bodySha256: "86c6cb7c7c966c3baafb95b0ab31b519cae8f513d46f01042672912d906df0ec",
  });
  assert.equal(verifySandboxIpn(ipnBody, ipnSignature, "wrong-secret").signatureMatched, false);
  assert.equal(
    verifySandboxIpn(
      Buffer.from(ipnBody.toString("utf8").replace('"finished"', '"failed"')),
      ipnSignature,
      ipnSecret,
    ).signatureMatched,
    false,
  );
});

const nestedIpnBody = Buffer.from(
  '{"payment_status":"finished","fee":{"withdrawalFee":0,"depositFee":0.01,"currency":"btc","serviceFee":0},"price_amount":10.00,"payment_id":123456789,"pay_currency":"trx","actually_paid_at_fiat":0,"order_id":null,"pay_amount":15,"actually_paid":15,"price_currency":"usd"}',
);
const nestedIpnSignature =
  "28fc964d6b417fa8bcfd475454fee49eea4a03f11bb16efcfecd04559d27618fcce4ff68949625a32a5db06f83d3c28e9acc9828251dc4680f6eec93d9c315a4";

// This fixture includes the provider's nested fee object and exact numeric tokens.
// Its independent HMAC proves recursive key ordering and Node number normalization without treating
// a valid signature as paid evidence.
void test("nested fee IPN matches the recursive provider vector without qualifying payment", () => {
  assert.deepEqual(verifySandboxIpn(nestedIpnBody, nestedIpnSignature, ipnSecret), {
    qualification: "NOT_QUALIFIED",
    signatureMatched: true,
    bodySha256: "60739461d73ef7bde87e75cbea2e79aa13f16ccb8ceb17d133610459f84a8535",
  });
  assert.equal(
    verifySandboxIpn(nestedIpnBody, nestedIpnSignature, "wrong-secret").signatureMatched,
    false,
  );
});

void test("duplicate, unusual-key, array and top-level IPN variants fail closed", () => {
  for (const body of [
    '{"payment_id":"p1","payment_id":"p2"}',
    '{"fee":{"currency":"btc","currency":"usd"}}',
    '{"fee":[1]}',
    '{"2":"numeric-key"}',
    "[]",
  ]) {
    assert.throws(() => verifySandboxIpn(Buffer.from(body), ipnSignature, ipnSecret));
  }
  assert.throws(() => verifySandboxIpn(ipnBody, "invalid", ipnSecret));
  assert.throws(() => verifySandboxIpn(ipnBody, ipnSignature, ""));
  assert.throws(() => verifySandboxIpn(Buffer.alloc(256 * 1024 + 1), ipnSignature, ipnSecret));
});

void test("raw client retains the original body without commercial admission", async () => {
  const raw = '{"payment_id":9007199254740993,"actually_paid":0.123456789012345678}';
  const receipt = await readSandboxPayment(input, async () => new Response(raw));
  assert.equal(receipt.httpStatus, 200);
  assert.equal(Buffer.from(receipt.body).toString("utf8"), raw);
  assert.equal(receipt.request.method, "GET");
  assert.equal(receipt.merchantScope, input.merchantScope);
  assert.equal("completion" in receipt, false);
  assert.equal("apiKey" in receipt, false);
});

void test("root scanner respects escaped strings and rejects duplicate decoded keys", async () => {
  const raw = JSON.stringify({
    payment_id: 42,
    note: 'quoted " text with \\ { : } '.repeat(4096),
    nested: { key: "value" },
  });
  const report = await captureSandboxPayment(input, async () => new Response(raw));
  assert.ok(report.observationAvailable);
  assert.deepEqual(report.fields["payment_id"], { kind: "number", value: "42" });
  await assert.rejects(
    captureSandboxPayment(
      input,
      async () => new Response('{"payment_id":42,"payment_\\u0069d":43}'),
    ),
    /Ambiguous/u,
  );
});

const listInput = {
  base: input.base,
  apiKey: input.apiKey,
  merchantScope: input.merchantScope,
  bearerToken: "synthetic-bearer-token",
  invoiceId: "42",
  page: 0,
  limit: 2,
};

void test("invoice lookup keeps independent IDs, exact amounts and observed pagination", async () => {
  let calls = 0;
  const raw =
    '{"data":[{"invoice_id":42,"payment_id":9007199254740993,"actually_paid":9.999999999999999999},{"invoice_id":"42","payment_id":"p2"}],"page":0,"limit":2,"total":3,"pagesCount":2}';
  const result = await captureSandboxInvoicePayments(listInput, async (url, options) => {
    calls += 1;
    assert.equal(url, `${input.base}/payment/?invoiceId=42&page=0&limit=2`);
    assert.ok(options);
    assert.equal(options.method, "GET");
    assert.equal(options.redirect, "error");
    assert.equal(
      new Headers(options.headers).get("authorization"),
      "Bearer synthetic-bearer-token",
    );
    assert.equal(new Headers(options.headers).get("x-api-key"), input.apiKey);
    return new Response(raw);
  });
  assert.equal(calls, 1);
  assert.equal(result.qualification, "NOT_QUALIFIED");
  assert.equal(result.responseSha256, createHash("sha256").update(raw).digest("hex"));
  assert.ok(result.observationAvailable);
  assert.equal(result.payments.length, 2);
  assert.deepEqual(result.payments[0]?.["payment_id"], {
    kind: "number",
    value: "9007199254740993",
  });
  assert.deepEqual(result.payments[0]["actually_paid"], {
    kind: "number",
    value: "9.999999999999999999",
  });
  assert.deepEqual(result.payments[1]?.["payment_id"], { kind: "string", value: "p2" });
  assert.deepEqual(result.pagination["pagesCount"], { kind: "number", value: "2" });
  assert.equal(JSON.stringify(result).includes(listInput.bearerToken), false);
  const receipt = await readSandboxInvoicePayments(listInput, async () => new Response(raw));
  assert.equal(Buffer.from(receipt.body).toString("utf8"), raw);
  assert.equal("bearerToken" in receipt, false);
});

void test("list refuses malformed rows, duplicate nested keys and credential echoes", async () => {
  for (const raw of [
    '{"data":null}',
    '{"data":[{"payment_id":"p1","payment_id":"p2"}]}',
    '{"data":[[]]}',
    '{"data":[{"payment_status":"synthetic-bearer-token"}]}',
    '{"data":[{},{},{}]}',
  ]) {
    await assert.rejects(captureSandboxInvoicePayments(listInput, async () => new Response(raw)));
  }
});

void test("empty and unauthorized pages remain unqualified without implicit retries", async () => {
  let calls = 0;
  const empty = await captureSandboxInvoicePayments(listInput, async () => {
    calls += 1;
    return new Response('{"data":[],"page":0,"total":0}');
  });
  assert.ok(empty.observationAvailable);
  assert.deepEqual(empty.payments, []);
  assert.equal(empty.qualification, "NOT_QUALIFIED");
  const denied = await captureSandboxInvoicePayments(listInput, async () => {
    calls += 1;
    return new Response("PRIVATE", { status: 401 });
  });
  assert.equal(calls, 2);
  assert.equal(denied.httpStatus, 401);
  assert.equal("payments" in denied, false);
  assert.equal(denied.qualification, "NOT_QUALIFIED");
});

void test("invalid list configuration is refused before transport", async () => {
  for (const invalid of [
    { ...listInput, invoiceId: "../payment" },
    { ...listInput, page: -1 },
    { ...listInput, limit: 51 },
    { ...listInput, bearerToken: "" },
    { ...listInput, base: "https://api.nowpayments.io/v1" },
  ]) {
    await assert.rejects(captureSandboxInvoicePayments(invalid, unexpected));
  }
});

const paymentScope: PaymentScope = {
  applicationId: "independent",
  paymentAccountId: "synthetic-account",
  provider: "nowpayments",
  environment: "sandbox",
};

const fixedOffer: OfferSnapshot = {
  applicationId: paymentScope.applicationId,
  offerId: "fixed",
  version: "1",
  policyVersion: "synthetic-policy",
  profile: "one_time",
  currency: "USD",
  allowZeroTotal: false,
  lines: [],
  fixedQuote: {
    quoteId: "quote-1",
    benefitSlotId: "allowance",
    amount: { currency: "USD", minorUnits: "1050" },
  },
};

function signed(body: string): string {
  const payload = JSON.parse(body) as Record<string, unknown>;
  return createHmac("sha512", ipnSecret)
    .update(JSON.stringify(payload, Object.keys(payload).toSorted()))
    .digest("hex");
}

function syntheticDirect(
  checkoutChanges: Record<string, string> = {},
  underpaymentToleranceBps = 0,
) {
  let calls = 0;
  let reads = 0;
  let order = "";
  let latest: Record<string, string> = {};
  let lost = false;
  const transport: typeof fetch = async (url, options) => {
    assert.ok(options);
    assert.equal(new Headers(options.headers).get("x-api-key"), "synthetic-provider");
    if (options.method === "POST") {
      calls += 1;
      assert.equal(url, "https://api-sandbox.nowpayments.io/v1/payment");
      assert.ok(typeof options.body === "string");
      const body = JSON.parse(options.body) as Record<string, unknown>;
      assert.equal(body["price_amount"], "10.50");
      assert.equal(body["pay_currency"], "usdttrc20");
      assert.equal(body["is_fixed_rate"], true);
      assert.equal(body["is_fee_paid_by_user"], true);
      assert.equal(typeof body["order_id"], "string");
      order = String(body["order_id"]);
      latest = {
        payment_id: "p-1050",
        order_id: order,
        price_currency: "usd",
        price_amount: "10.50",
        pay_currency: "usdttrc20",
        pay_amount: "10.50",
        pay_address: "syntheticDepositAddress",
        payment_status: "waiting",
        updated_at: "2026-12-06T10:00:00Z",
        network: "trx",
        ...checkoutChanges,
      };
      if (lost) {
        throw new Error("Synthetic response lost after dispatch");
      }
    } else {
      reads += 1;
      assert.equal(url, "https://api-sandbox.nowpayments.io/v1/payment/p-1050");
    }
    return new Response(JSON.stringify(latest));
  };
  const provider = createNowPaymentsProvider({
    scope: paymentScope,
    apiKey: "synthetic-provider",
    transport,
    webhook: { endpointId: "destination", secret: ipnSecret },
    underpaymentToleranceBps,
  });
  const payments = createPayments({
    scope: paymentScope,
    producerNamespace: "independent",
    provider,
    store: new MemoryPaymentStore(),
    catalog: {
      resolveOffer: async (_, id) =>
        id === "monthly"
          ? {
              applicationId: paymentScope.applicationId,
              offerId: "monthly",
              version: "1",
              policyVersion: "synthetic-policy",
              currency: "USD",
              allowZeroTotal: false,
              profile: "monthly",
              lines: [{ providerPriceRef: "old-price", benefitSlotId: "slot", quantity: 1 }],
            }
          : fixedOffer,
    },
  });
  return {
    payments,
    provider,
    calls: () => calls,
    reads: () => reads,
    loseResponse: () => {
      lost = true;
    },
    set: (changes: Record<string, string>) => {
      latest = { ...latest, ...changes };
      return JSON.stringify(latest);
    },
  };
}

void test("public synthetic provider uses durable one-time binding and authenticated collection proof", async () => {
  const { payments, provider, calls, reads, set } = syntheticDirect();
  try {
    const command = { buyerId: "buyer", offerId: "fixed", requestKey: "one" };
    const checkout = await payments.startPurchase(command);
    assert.equal(checkout.kind, "succeeded");
    assert.equal(checkout.value.transactionRef, "p-1050");
    assert.deepEqual(checkout.value.checkout.transfer, {
      address: "syntheticDepositAddress",
      asset: "usdttrc20",
      amount: "10.5",
    });
    assert.deepEqual(await payments.startPurchase(command), checkout);
    assert.equal(calls(), 1);
    const body = set({
      payment_status: "finished",
      updated_at: "2026-12-06T10:01:00Z",
      actually_paid: "10.50",
      actually_paid_at_fiat: "10.50",
    });
    assert.equal(provider.verifyWebhook(Buffer.from(body), "bad").kind, "rejected");
    const verifiedInput = provider.verifyWebhook(Buffer.from(body), signed(body));
    assert.equal(verifiedInput.kind, "succeeded");
    assert.equal((await payments.ingestVerifiedInput(verifiedInput.value)).kind, "succeeded");
    assert.equal(reads(), 0, "Durable IPN admission must not wait for external GET");
    assert.equal(await payments.processInbox(verifiedInput.value.inputId), "processed");
    assert.equal(reads(), 1);
    let purchase = await payments.readPurchase("buyer", checkout.value.intentId);
    assert.equal(purchase?.transactions[0]?.completion, undefined);
    await payments.repair();
    purchase = await payments.readPurchase("buyer", checkout.value.intentId);
    const fact = purchase?.transactions[0]?.completion;
    assert.ok(fact);
    assert.equal(fact.classification, "one_time");
    assert.deepEqual(fact.total, { currency: "USD", minorUnits: "1050" });
    assert.deepEqual(fact.offer.fixedQuote, fixedOffer.fixedQuote);
    assert.deepEqual(fact.lines, []);
    assert.equal(fact.providerSubscriptionRef, undefined);
    assert.equal(fact.source.kind, "authenticated_api");
    assert.deepEqual(purchase?.transactions[0]?.flags, []);
    assert.equal(await payments.processInbox(verifiedInput.value.inputId), "duplicate");
    await payments.refreshPurchase("buyer", checkout.value.intentId);
    assert.equal(
      (await payments.readPurchase("buyer", checkout.value.intentId))?.transactions[0]?.completion
        ?.factId,
      fact.factId,
    );
    assert.equal(calls(), 1);
  } finally {
    payments.stop();
    await payments.drain();
  }
});

void test("underpaid finished, wrong asset, wrong correlation and missing paid proof never complete", async () => {
  for (const invalid of [
    { actually_paid: "10.49" },
    { actually_paid: "10.499999" },
    { actually_paid: "" },
    { pay_amount: "0" },
    { price_amount: "10.49" },
    { pay_currency: "btc" },
    { network: "eth" },
    { network: "" },
    { order_id: "other-intent" },
    { payment_status: "partially_paid" },
  ]) {
    const { payments, set } = syntheticDirect();
    try {
      const result = await payments.startPurchase({
        buyerId: "buyer",
        offerId: "fixed",
        requestKey: "x",
      });
      assert.equal(result.kind, "succeeded");
      set({
        payment_status: "finished",
        updated_at: "2026-12-06T10:01:00Z",
        actually_paid: "10.50",
        actually_paid_at_fiat: "10.50",
        ...invalid,
      });
      await payments.refreshPurchase("buyer", result.value.intentId);
      const transaction = (await payments.readPurchase("buyer", result.value.intentId))
        ?.transactions[0];
      assert.equal(transaction?.completion, undefined);
      assert.ok((transaction?.flags.length ?? 0) > 0);
    } finally {
      payments.stop();
      await payments.drain();
    }
  }
});

void test("monthly capability fails before dispatch and unknown direct mutation is never implicitly repeated", async () => {
  const { payments, calls, loseResponse } = syntheticDirect();
  try {
    const monthly = await payments.startPurchase({
      buyerId: "buyer",
      offerId: "monthly",
      requestKey: "m",
    });
    assert.deepEqual(monthly, { kind: "unsupported", capability: "subscription_read" });
    assert.equal(calls(), 0);
    loseResponse();
    const command = { buyerId: "buyer", offerId: "fixed", requestKey: "lost" };
    const first = await payments.startPurchase(command);
    assert.equal(first.kind, "outcome_unknown");
    assert.deepEqual(await payments.startPurchase(command), first);
    await payments.repair();
    assert.equal(calls(), 1);
  } finally {
    payments.stop();
    await payments.drain();
  }
});

void test("authenticated IPN without a provider version is retained without granting", async () => {
  const { payments, provider, set } = syntheticDirect();
  try {
    const checkout = await payments.startPurchase({
      buyerId: "buyer",
      offerId: "fixed",
      requestKey: "unversioned",
    });
    assert.equal(checkout.kind, "succeeded");
    const body = set({
      payment_status: "finished",
      updated_at: "",
      actually_paid: "10.50",
      actually_paid_at_fiat: "10.50",
    });
    const verified = provider.verifyWebhook(Buffer.from(body), signed(body));
    assert.equal(verified.kind, "succeeded");
    assert.equal(verified.value.observation.kind, "unsupported");
    assert.equal((await payments.ingestVerifiedInput(verified.value)).kind, "succeeded");
    assert.equal(await payments.processInbox(verified.value.inputId), "conflict");
    const purchase = await payments.readPurchase("buyer", checkout.value.intentId);
    assert.equal(purchase?.transactions[0]?.completion, undefined);
    set({ updated_at: "2026-12-06T10:02:00Z" });
    assert.equal(await payments.processInbox(verified.value.inputId), "processed");
    await payments.repair();
    const resolved = await payments.readPurchase("buyer", checkout.value.intentId);
    assert.equal(resolved?.transactions[0]?.completion?.source.kind, "authenticated_api");
    assert.deepEqual(resolved.transactions[0].flags, []);
  } finally {
    payments.stop();
    await payments.drain();
  }
});

void test("contradictory or terminal direct checkout never returns transfer instructions", async () => {
  for (const changes of [{ network: "eth" }, { payment_status: "finished" }]) {
    const { payments, calls } = syntheticDirect(changes);
    try {
      const command = { buyerId: "buyer", offerId: "fixed", requestKey: "invalid-checkout" };
      const result = await payments.startPurchase(command);
      assert.equal(result.kind, "outcome_unknown");
      assert.deepEqual(await payments.startPurchase(command), result);
      assert.equal(calls(), 1);
    } finally {
      payments.stop();
      await payments.drain();
    }
  }
});

void test("contradictory and terminal signed evidence remains held after a newer clean API read", async () => {
  for (const changes of [
    { network: "eth" },
    { actually_paid: "10.49" },
    { payment_status: "confirming", price_currency: "eur" },
    { payment_status: "partially_paid" },
    { payment_status: "refunded" },
    { payment_status: "failed" },
    { payment_status: "expired" },
  ]) {
    const { payments, provider, reads, set } = syntheticDirect();
    try {
      const checkout = await payments.startPurchase({
        buyerId: "buyer",
        offerId: "fixed",
        requestKey: "contradiction",
      });
      assert.equal(checkout.kind, "succeeded");
      const body = set({
        payment_status: "finished",
        updated_at: "2026-12-06T10:01:00Z",
        actually_paid: "10.50",
        actually_paid_at_fiat: "10.50",
        ...changes,
      });
      const verified = provider.verifyWebhook(Buffer.from(body), signed(body));
      assert.equal(verified.kind, "succeeded");
      assert.equal((await payments.ingestVerifiedInput(verified.value)).kind, "succeeded");
      assert.equal(await payments.processInbox(verified.value.inputId), "quarantined");
      assert.equal(reads(), 0, "adverse signed evidence must not trigger an authenticated read");

      set({
        payment_status: "finished",
        updated_at: "2026-12-06T10:02:00Z",
        price_currency: "usd",
        price_amount: "10.50",
        pay_currency: "usdttrc20",
        pay_amount: "10.50",
        actually_paid: "10.50",
        actually_paid_at_fiat: "10.50",
        network: "trx",
      });
      assert.equal(
        (await payments.refreshPurchase("buyer", checkout.value.intentId)).kind,
        "succeeded",
      );
      assert.equal(reads(), 1);
      const transaction = (await payments.readPurchase("buyer", checkout.value.intentId))
        ?.transactions[0];
      assert.ok(transaction);
      assert.ok(transaction.flags.includes("unsupported"));
      assert.ok(transaction.pendingAdverse.includes(verified.value.inputId));
    } finally {
      payments.stop();
      await payments.drain();
    }
  }
});

void test("authenticated API adverse reads stay held after a newer clean read", async () => {
  for (const changes of [
    { payment_status: "failed" },
    { payment_status: "expired" },
    { payment_status: "partially_paid" },
    { payment_status: "refunded" },
    { network: "eth" },
    { actually_paid: "10.49" },
  ]) {
    const { payments, set } = syntheticDirect();
    try {
      const checkout = await payments.startPurchase({
        buyerId: "buyer",
        offerId: "fixed",
        requestKey: "api-adverse",
      });
      assert.equal(checkout.kind, "succeeded");
      set({
        payment_status: "finished",
        updated_at: "2026-12-06T10:01:00Z",
        actually_paid: "10.50",
        actually_paid_at_fiat: "10.50",
        ...changes,
      });
      assert.equal(
        (await payments.refreshPurchase("buyer", checkout.value.intentId)).kind,
        "succeeded",
      );
      let transaction = (await payments.readPurchase("buyer", checkout.value.intentId))
        ?.transactions[0];
      assert.ok(transaction);
      assert.ok(transaction.pendingAdverse.length > 0);
      assert.ok(transaction.flags.includes("pending_adverse"));

      set({
        payment_status: "finished",
        updated_at: "2026-12-06T10:02:00Z",
        price_currency: "usd",
        price_amount: "10.50",
        pay_currency: "usdttrc20",
        pay_amount: "10.50",
        actually_paid: "10.50",
        actually_paid_at_fiat: "10.50",
        network: "trx",
      });
      assert.equal(
        (await payments.refreshPurchase("buyer", checkout.value.intentId)).kind,
        "succeeded",
      );
      transaction = (await payments.readPurchase("buyer", checkout.value.intentId))
        ?.transactions[0];
      assert.ok(transaction);
      assert.ok(transaction.pendingAdverse.length > 0);
      assert.ok(transaction.flags.includes("pending_adverse"));
    } finally {
      payments.stop();
      await payments.drain();
    }
  }
});

void test("sandbox provider uses documented direct payment and authenticated read", async () => {
  let posts = 0;
  let reads = 0;
  let orderId = "";
  let latest: Record<string, unknown> = {};
  const callbackUrl = "https://payments.example.test/webhooks/nowpayments";
  const transport: typeof fetch = async (url, options) => {
    assert.ok(options);
    const requestUrl = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
    const parsed = new URL(requestUrl);
    assert.equal(parsed.origin, "https://api-sandbox.nowpayments.io");
    assert.equal(new Headers(options.headers).get("x-api-key"), "merchant-sandbox-api-key");
    if (options.method === "POST") {
      posts += 1;
      assert.equal(parsed.pathname, "/v1/payment");
      assert.equal(options.redirect, "error");
      assert.ok(typeof options.body === "string");
      const body = JSON.parse(options.body) as Record<string, unknown>;
      assert.equal(body["price_amount"], "10.50");
      assert.equal(body["price_currency"], "usd");
      assert.equal(body["pay_currency"], "usdttrc20");
      assert.equal(body["ipn_callback_url"], callbackUrl);
      assert.equal(body["is_fixed_rate"], true);
      assert.equal(body["is_fee_paid_by_user"], true);
      assert.equal("case" in body, false);
      assert.equal(typeof body["order_id"], "string");
      orderId = String(body["order_id"]);
      latest = {
        payment_id: "p-1050",
        order_id: orderId,
        price_currency: "usd",
        price_amount: "10.50",
        pay_currency: "usdttrc20",
        pay_amount: "10.50",
        pay_address: "sandboxDepositAddress",
        payment_status: "waiting",
        updated_at: "2026-12-08T10:00:00Z",
        network: "trx",
      };
      return new Response(JSON.stringify(latest), { status: 201 });
    }
    reads += 1;
    assert.equal(parsed.pathname, "/v1/payment/p-1050");
    assert.equal(options.method, "GET");
    // The real authenticated GET carries no `actually_paid_at_fiat` (observed 2026-12-11).
    latest = {
      ...latest,
      payment_status: "finished",
      updated_at: "2026-12-08T10:01:00Z",
      actually_paid: "10.50",
    };
    return new Response(JSON.stringify(latest), { status: 200 });
  };
  // feePaidByUser is omitted: the buyer pays the provider fee by default.
  const provider = createNowPaymentsSandboxProvider({
    scope: paymentScope,
    apiKey: "merchant-sandbox-api-key",
    ipnCallbackUrl: callbackUrl,
    transport,
    webhook: { endpointId: "sandbox-endpoint", secret: ipnSecret },
  });
  const payments = createPayments({
    scope: paymentScope,
    producerNamespace: "sandbox-provider",
    provider,
    store: new MemoryPaymentStore(),
    catalog: { resolveOffer: async () => fixedOffer },
  });
  try {
    const checkout = await payments.startPurchase({
      buyerId: "buyer",
      offerId: "fixed",
      requestKey: "sandbox-one-time",
    });
    assert.equal(checkout.kind, "succeeded");
    assert.deepEqual(checkout.value.checkout.transfer, {
      address: "sandboxDepositAddress",
      asset: "usdttrc20",
      amount: "10.5",
    });
    // The documented and observed IPN reports a zero fiat valuation even when finished.
    const callback = {
      ...latest,
      payment_status: "finished",
      updated_at: "2026-12-08T10:01:00Z",
      actually_paid: "10.50",
      actually_paid_at_fiat: "0",
    };
    const body = JSON.stringify(callback);
    const verified = provider.verifyWebhook(Buffer.from(body), signed(body));
    assert.equal(verified.kind, "succeeded");
    assert.equal((await payments.ingestVerifiedInput(verified.value)).kind, "succeeded");
    assert.equal(await payments.processInbox(verified.value.inputId), "processed");
    await payments.repair();
    const purchase = await payments.readPurchase("buyer", checkout.value.intentId);
    assert.ok(purchase);
    assert.equal(purchase.transactions.length, 1);
    const transaction = purchase.transactions[0];
    assert.ok(transaction);
    assert.equal(transaction.completion?.classification, "one_time");
    assert.equal(transaction.completion.total.minorUnits, "1050");
    assert.equal(transaction.completion.source.kind, "authenticated_api");
    assert.equal(transaction.completion.source.apiProfile, "nowpayments-direct-quoted-v1");
    assert.equal(transaction.pendingAdverse.length, 0);
    assert.equal(posts, 1);
    assert.equal(reads, 1);
    assert.equal(orderId, checkout.value.intentId);
  } finally {
    payments.stop();
    await payments.drain();
  }
});

void test("sandbox lost POST response never triggers a retry", async () => {
  let posts = 0;
  const transport: typeof fetch = async (_url, options) => {
    assert.ok(options);
    if (options.method === "POST") {
      posts += 1;
      throw new Error("Sandbox response lost after dispatch");
    }
    throw new Error("A payment id was never returned");
  };
  const provider = createNowPaymentsSandboxProvider({
    scope: paymentScope,
    apiKey: "merchant-sandbox-api-key",
    ipnCallbackUrl: "https://payments.example.test/webhooks/nowpayments",
    feePaidByUser: true,
    transport,
    webhook: { endpointId: "sandbox-endpoint", secret: ipnSecret },
  });
  const payments = createPayments({
    scope: paymentScope,
    producerNamespace: "sandbox-unknown",
    provider,
    store: new MemoryPaymentStore(),
    catalog: { resolveOffer: async () => fixedOffer },
  });
  try {
    const command = { buyerId: "buyer", offerId: "fixed", requestKey: "lost-sandbox-response" };
    const first = await payments.startPurchase(command);
    const second = await payments.startPurchase(command);
    assert.equal(first.kind, "outcome_unknown");
    assert.deepEqual(second, first);
    assert.equal(posts, 1);
  } finally {
    payments.stop();
    await payments.drain();
  }
});

void test("sandbox factory rejects production scope and unsafe callback URLs", async () => {
  const base = {
    scope: paymentScope,
    apiKey: "merchant-sandbox-api-key",
    ipnCallbackUrl: "https://payments.example.test/webhooks/nowpayments",
    feePaidByUser: true,
    transport: unexpected,
    webhook: { endpointId: "sandbox-endpoint", secret: ipnSecret },
  };
  assert.throws(
    () =>
      createNowPaymentsSandboxProvider({
        ...base,
        scope: { ...paymentScope, environment: "production" },
      }),
    /sandbox/u,
  );
  for (const ipnCallbackUrl of [
    "http://payments.example.test/webhooks/nowpayments",
    "https://payments.example.test/other",
    "https://user:pass@payments.example.test/webhooks/nowpayments",
    "https://payments.example.test/webhooks/nowpayments?redirect=https://evil.test",
  ]) {
    assert.throws(
      () => createNowPaymentsSandboxProvider({ ...base, ipnCallbackUrl }),
      /HTTPS webhook endpoint/u,
    );
  }
});

// Shapes observed from the real NOWPayments sandbox on 2026-12-11: a simulated `finished`
// payment reports `actually_paid` 0, the authenticated GET has no `actually_paid_at_fiat`
// and no `network`, and the signed IPN carries a nested fee object and a numeric `updated_at`.
function sandboxObserved(orderId: string, status: string, actuallyPaid: string): string {
  return `{"payment_id":6180314270,"invoice_id":null,"payment_status":"${status}","pay_address":"sandboxDepositAddress","payin_extra_id":null,"price_amount":10.5,"price_currency":"usd","pay_amount":13.031147,"actually_paid":${actuallyPaid},"pay_currency":"usdttrc20","order_id":"${orderId}","order_description":null,"purchase_id":4899032840,"created_at":"2026-12-11T19:25:09.440Z","updated_at":"2026-12-11T19:26:21.931Z","outcome_amount":0.00042849,"outcome_currency":"btc","payout_hash":null,"payin_hash":null,"type":"crypto2crypto"}`;
}

function sandboxIpn(orderId: string, status: string, actuallyPaid: number): string {
  return JSON.stringify({
    actually_paid: actuallyPaid,
    actually_paid_at_fiat: 0,
    fee: { currency: "btc", depositFee: 0, serviceFee: 0, withdrawalFee: 0 },
    invoice_id: null,
    order_description: null,
    order_id: orderId,
    outcome_amount: 0.00042849,
    outcome_currency: "btc",
    parent_payment_id: null,
    pay_address: "sandboxDepositAddress",
    pay_amount: 13.031147,
    pay_currency: "usdttrc20",
    payin_extra_id: null,
    payment_id: 6180314270,
    payment_status: status,
    price_amount: 10.5,
    price_currency: "usd",
    purchase_id: "4899032840",
    updated_at: 1797017181927,
  });
}

function sortKeys(value: unknown): unknown {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(
        Object.keys(value)
          .toSorted()
          .map((key) => [key, sortKeys((value as Record<string, unknown>)[key])]),
      )
    : value;
}

function signedRecursive(body: string): string {
  return createHmac("sha512", ipnSecret)
    .update(JSON.stringify(sortKeys(JSON.parse(body))))
    .digest("hex");
}

async function sandboxRun(
  simulatedSandboxCollection: boolean | undefined,
  read: (order: string) => string,
) {
  let orderId = "";
  const transport: typeof fetch = async (_url, options) => {
    assert.ok(options);
    if (options.method === "POST") {
      assert.ok(typeof options.body === "string");
      orderId = String((JSON.parse(options.body) as Record<string, unknown>)["order_id"]);
      return new Response(sandboxObserved(orderId, "waiting", "0"), { status: 201 });
    }
    return new Response(read(orderId), { status: 200 });
  };
  const provider = createNowPaymentsSandboxProvider({
    scope: paymentScope,
    apiKey: "merchant-sandbox-api-key",
    ipnCallbackUrl: "https://payments.example.test/webhooks/nowpayments",
    feePaidByUser: false,
    ...(simulatedSandboxCollection === undefined ? {} : { simulatedSandboxCollection }),
    transport,
    webhook: { endpointId: "sandbox-endpoint", secret: ipnSecret },
  });
  const payments = createPayments({
    scope: paymentScope,
    producerNamespace: "sandbox-simulated",
    provider,
    store: new MemoryPaymentStore(),
    catalog: { resolveOffer: async () => fixedOffer },
  });
  try {
    const checkout = await payments.startPurchase({
      buyerId: "buyer",
      offerId: "fixed",
      requestKey: "sandbox-simulated-collection",
    });
    assert.equal(checkout.kind, "succeeded");
    const body = sandboxIpn(orderId, "finished", 0);
    const verified = provider.verifyWebhook(Buffer.from(body), signedRecursive(body));
    assert.equal(verified.kind, "succeeded");
    assert.equal((await payments.ingestVerifiedInput(verified.value)).kind, "succeeded");
    const inbox = await payments.processInbox(verified.value.inputId);
    await payments.repair();
    const purchase = await payments.readPurchase("buyer", checkout.value.intentId);
    assert.ok(purchase);
    return { purchase, verified: verified.value, inbox };
  } finally {
    payments.stop();
    await payments.drain();
  }
}

void test("observed sandbox zero collection is held unless the sandbox factory opts in", async () => {
  for (const option of [undefined, false]) {
    const { purchase, verified, inbox } = await sandboxRun(option, (order) =>
      sandboxObserved(order, "finished", "0"),
    );
    assert.equal(inbox, "quarantined");
    assert.equal(verified.adverseTransactionRef, "6180314270");
    assert.equal(purchase.transactions[0]?.completion, undefined);
  }
});

void test("opt-in sandbox simulation completes the exact fixed quote from the authenticated read", async () => {
  const { purchase, verified, inbox } = await sandboxRun(true, (order) =>
    sandboxObserved(order, "finished", "0"),
  );
  assert.equal(inbox, "processed");
  assert.equal(verified.adverseTransactionRef, undefined);
  assert.equal(verified.source.apiProfile, "nowpayments-direct-sandbox-simulated-v1");
  const transaction = purchase.transactions[0];
  assert.ok(transaction?.completion);
  assert.equal(transaction.completion.classification, "one_time");
  assert.equal(transaction.completion.total.minorUnits, "1050");
  assert.equal(transaction.completion.source.kind, "authenticated_api");
  assert.equal(transaction.pendingAdverse.length, 0);
});

void test("opt-in sandbox simulation never relaxes partial or short amounts", async () => {
  for (const read of [
    (order: string) => sandboxObserved(order, "partially_paid", "0"),
    (order: string) => sandboxObserved(order, "finished", "5.000001"),
    (order: string) => sandboxObserved(order, "finished", "13.031146"),
  ]) {
    const { purchase } = await sandboxRun(true, read);
    assert.equal(purchase.transactions[0]?.completion, undefined);
  }
});

// The simulation only replaces the missing crypto amount. Every other binding of the fixed quote
// still has to hold, and a zero-paid payment that is not `finished` never completes.
void test("opt-in sandbox simulation keeps every quote binding and the finished status", async () => {
  const zeroFinished = (order: string) => sandboxObserved(order, "finished", "0");
  for (const read of [
    (order: string) => zeroFinished(order).replace('"usdttrc20"', '"usdterc20"'),
    (order: string) =>
      zeroFinished(order).replace('"price_currency":"usd"', '"price_currency":"eur"'),
    (order: string) => zeroFinished(order).replace('"price_amount":10.5', '"price_amount":10.49'),
    (order: string) => zeroFinished(order).replace('"type":', '"network":"eth","type":'),
    (order: string) =>
      zeroFinished(order).replace(
        '"actually_paid":0',
        '"actually_paid":0,"actually_paid_at_fiat":10.5',
      ),
    (order: string) => sandboxObserved(order, "expired", "0"),
    (order: string) => sandboxObserved(order, "failed", "0"),
    (order: string) => sandboxObserved(order, "confirmed", "0"),
  ]) {
    const { purchase } = await sandboxRun(true, read);
    assert.equal(purchase.transactions[0]?.completion, undefined, read("order"));
  }
  const { purchase, verified } = await sandboxRun(true, (order) =>
    sandboxObserved(order, "finished", "0.000"),
  );
  assert.equal(verified.source.apiProfile, "nowpayments-direct-sandbox-simulated-v1");
  assert.equal(purchase.transactions[0]?.completion?.total.minorUnits, "1050");
});

void test("the simulation option never reaches production scope", () => {
  assert.throws(
    () =>
      createNowPaymentsSandboxProvider({
        scope: { ...paymentScope, environment: "production" },
        apiKey: "merchant-sandbox-api-key",
        ipnCallbackUrl: "https://payments.example.test/webhooks/nowpayments",
        simulatedSandboxCollection: true,
        transport: unexpected,
        webhook: { endpointId: "sandbox-endpoint", secret: ipnSecret },
      }),
    /sandbox/u,
  );
});

void test("receipt identity includes the collection policy, so a changed policy never deduplicates", () => {
  const body = Buffer.from(sandboxIpn("intent-policy", "finished", 0));
  const signature = signedRecursive(body.toString());
  const receipts = [undefined, true].map((simulatedSandboxCollection) => {
    const provider = createNowPaymentsSandboxProvider({
      scope: paymentScope,
      apiKey: "merchant-sandbox-api-key",
      ipnCallbackUrl: "https://payments.example.test/webhooks/nowpayments",
      feePaidByUser: false,
      ...(simulatedSandboxCollection === undefined ? {} : { simulatedSandboxCollection }),
      transport: unexpected,
      webhook: { endpointId: "sandbox-endpoint", secret: ipnSecret },
    });
    const verified = provider.verifyWebhook(body, signature);
    assert.equal(verified.kind, "succeeded");
    return verified.value;
  });
  const [exact, simulated] = receipts;
  assert.ok(exact && simulated);
  assert.equal(exact.source.representationDigest, simulated.source.representationDigest);
  assert.notEqual(exact.inputId, simulated.inputId);
  assert.notEqual(exact.source.receiptId, simulated.source.receiptId);
  assert.equal(exact.adverseTransactionRef, "6180314270");
  assert.equal(simulated.adverseTransactionRef, undefined);
  // The identity is stable for the same bytes under the same policy.
  const again = createNowPaymentsSandboxProvider({
    scope: paymentScope,
    apiKey: "merchant-sandbox-api-key",
    ipnCallbackUrl: "https://payments.example.test/webhooks/nowpayments",
    feePaidByUser: false,
    simulatedSandboxCollection: true,
    transport: unexpected,
    webhook: { endpointId: "sandbox-endpoint", secret: ipnSecret },
  }).verifyWebhook(body, signature);
  assert.equal(again.kind, "succeeded");
  assert.equal(again.value.inputId, simulated.inputId);
});

/** settleSynthetic reads one settled synthetic payment and returns its transaction and IPN receipt. */
async function settleSynthetic(changes: Record<string, string>, underpaymentToleranceBps = 0) {
  const { payments, provider, set } = syntheticDirect({}, underpaymentToleranceBps);
  try {
    const checkout = await payments.startPurchase({
      buyerId: "buyer",
      offerId: "fixed",
      requestKey: "quoted-collection",
    });
    assert.equal(checkout.kind, "succeeded");
    const body = set({
      payment_status: "finished",
      updated_at: "2026-12-06T10:01:00Z",
      ...changes,
    });
    const verified = provider.verifyWebhook(Buffer.from(body), signed(body));
    assert.equal(verified.kind, "succeeded");
    assert.equal((await payments.ingestVerifiedInput(verified.value)).kind, "succeeded");
    await payments.processInbox(verified.value.inputId);
    await payments.repair();
    const transaction = (await payments.readPurchase("buyer", checkout.value.intentId))
      ?.transactions[0];
    assert.ok(transaction);
    return { transaction, ipn: verified.value };
  } finally {
    payments.stop();
    await payments.drain();
  }
}

void test("fiat valuation is not proof: the fixed quote and exact crypto amount complete", async () => {
  for (const fiat of [{}, { actually_paid_at_fiat: "0" }, { actually_paid_at_fiat: "10.47" }]) {
    const { transaction, ipn } = await settleSynthetic({ actually_paid: "10.50", ...fiat });
    assert.equal(ipn.adverseTransactionRef, undefined);
    assert.equal(transaction.completion?.total.minorUnits, "1050");
    assert.equal(transaction.completion.source.kind, "authenticated_api");
    assert.equal(transaction.completion.source.apiProfile, "nowpayments-direct-quoted-v1");
    assert.deepEqual(transaction.flags, []);
  }
});

void test("an overpaid payment completes the quote and marks the surplus for review", async () => {
  const { transaction, ipn } = await settleSynthetic({ actually_paid: "10.600001" });
  assert.equal(ipn.adverseTransactionRef, undefined);
  assert.equal(ipn.source.apiProfile, "nowpayments-direct-quoted-overpaid-v1");
  assert.equal(transaction.completion?.total.minorUnits, "1050");
  assert.equal(transaction.completion.source.apiProfile, "nowpayments-direct-quoted-overpaid-v1");
  assert.deepEqual(transaction.flags, []);
});

void test("underpayment tolerance completes a small shortfall and holds anything shorter", async () => {
  // 50 basis points of 10.50 USDT is 0.0525, so 10.4475 is the smallest accepted amount.
  for (const [status, paid] of [
    ["finished", "10.4475"],
    ["finished", "10.49"],
    ["partially_paid", "10.4475"],
  ] as const) {
    const { transaction, ipn } = await settleSynthetic(
      { payment_status: status, actually_paid: paid },
      50,
    );
    assert.equal(ipn.adverseTransactionRef, undefined, `${status} ${paid}`);
    assert.equal(transaction.completion?.total.minorUnits, "1050", `${status} ${paid}`);
    assert.equal(
      transaction.completion.source.apiProfile,
      "nowpayments-direct-quoted-underpaid-tolerated-v1",
    );
  }
  for (const [status, paid, tolerance] of [
    ["finished", "10.447499", 50],
    ["partially_paid", "10.447499", 50],
    ["partially_paid", "10.49", 0],
    ["finished", "10.49", 0],
    ["partially_paid", "10.50", 50],
  ] as const) {
    const { transaction, ipn } = await settleSynthetic(
      { payment_status: status, actually_paid: paid },
      tolerance,
    );
    assert.equal(ipn.adverseTransactionRef, "p-1050", `${status} ${paid} ${tolerance}`);
    assert.equal(transaction.completion, undefined, `${status} ${paid} ${tolerance}`);
    assert.ok(transaction.flags.includes("pending_adverse"), `${status} ${paid} ${tolerance}`);
  }
});

void test("factories validate the fee payer and the underpayment tolerance", () => {
  const sandbox = {
    scope: paymentScope,
    apiKey: "merchant-sandbox-api-key",
    ipnCallbackUrl: "https://payments.example.test/webhooks/nowpayments",
    transport: unexpected,
    webhook: { endpointId: "sandbox-endpoint", secret: ipnSecret },
  };
  assert.doesNotThrow(() => createNowPaymentsSandboxProvider(sandbox));
  assert.doesNotThrow(() =>
    createNowPaymentsSandboxProvider({
      ...sandbox,
      feePaidByUser: false,
      underpaymentToleranceBps: 500,
    }),
  );
  const synthetic = {
    scope: paymentScope,
    apiKey: "synthetic-provider",
    transport: unexpected,
    webhook: { endpointId: "destination", secret: ipnSecret },
  };
  for (const underpaymentToleranceBps of [-1, 501, 1.5, Number.NaN, "5" as unknown as number]) {
    assert.throws(
      () => createNowPaymentsSandboxProvider({ ...sandbox, underpaymentToleranceBps }),
      TypeError,
    );
    assert.throws(
      () => createNowPaymentsProvider({ ...synthetic, underpaymentToleranceBps }),
      TypeError,
    );
  }
  assert.throws(
    () =>
      createNowPaymentsSandboxProvider({
        ...sandbox,
        feePaidByUser: "yes" as unknown as boolean,
      }),
    TypeError,
  );
});

void test("a real sandbox collection under the simulation option keeps its quoted profile", async () => {
  for (const [paid, profile] of [
    ["13.031147", "nowpayments-direct-quoted-v1"],
    ["13.5", "nowpayments-direct-quoted-overpaid-v1"],
  ] as const) {
    const { purchase } = await sandboxRun(true, (order) =>
      sandboxObserved(order, "finished", paid),
    );
    const completion = purchase.transactions[0]?.completion;
    assert.equal(completion?.total.minorUnits, "1050", paid);
    assert.equal(completion.source.apiProfile, profile, paid);
  }
});

// A captured genuine IPN re-encoded with a longer amount lexeme of the same double value keeps
// the HMAC (it signs Node's number form) but would read as a different exact amount.
void test("a signed IPN whose number lexeme is not its shortest form is refused", () => {
  const secret = "ipn-secret-for-lexeme-test";
  const genuine =
    '{"payment_id":6180314270,"payment_status":"finished","price_amount":10.5,"price_currency":"usd","pay_amount":13.031147,"actually_paid":13.031147,"pay_currency":"usdttrc20","order_id":"intent-1","updated_at":1797017181927}';
  const signature = createHmac("sha512", secret)
    .update(JSON.stringify(sortKeys(JSON.parse(genuine))))
    .digest("hex");
  assert.equal(verifySandboxIpn(Buffer.from(genuine), signature, secret).signatureMatched, true);
  for (const lexeme of ["13.0311469999999999999", "13.03114700000000000001"]) {
    assert.equal(Number(lexeme), 13.031147);
    const tampered = genuine.replace('"actually_paid":13.031147', `"actually_paid":${lexeme}`);
    assert.throws(() => verifySandboxIpn(Buffer.from(tampered), signature, secret), lexeme);
  }
  // Trailing zeros and exponent forms denote the same exact value and still verify.
  for (const [from, to] of [
    ['"price_amount":10.5', '"price_amount":10.50'],
    ['"pay_amount":13.031147', '"pay_amount":13031147e-6'],
  ] as const) {
    const equivalent = genuine.replace(from, to);
    assert.equal(
      verifySandboxIpn(Buffer.from(equivalent), signature, secret).signatureMatched,
      true,
      to,
    );
  }
  // Unauthenticated bytes reach this check before the signature. Zeros up to the token limit still
  // compare exactly, and a 100k-character token inside the body limit is refused at once.
  const padded = genuine.replace(
    '"actually_paid":13.031147',
    `"actually_paid":13.031147${"0".repeat(200)}`,
  );
  assert.equal(verifySandboxIpn(Buffer.from(padded), signature, secret).signatureMatched, true);
  assert.throws(() =>
    verifySandboxIpn(
      Buffer.from(
        genuine.replace(
          '"actually_paid":13.031147',
          `"actually_paid":13.031147${"0".repeat(200)}1`,
        ),
      ),
      signature,
      secret,
    ),
  );
  for (const tail of ["", "1"]) {
    const long = genuine.replace(
      '"actually_paid":13.031147',
      `"actually_paid":13.031147${"0".repeat(100_000)}${tail}`,
    );
    const started = performance.now();
    assert.throws(() => verifySandboxIpn(Buffer.from(long), signature, secret), /longer/u);
    assert.ok(performance.now() - started < 1000, "A long number token must be refused quickly");
  }
});

void test("an expired payment that received nothing is marked unfunded until funds appear", async () => {
  const { payments, provider, set } = syntheticDirect();
  try {
    const checkout = await payments.startPurchase({
      buyerId: "buyer",
      offerId: "fixed",
      requestKey: "unpaid-expiry",
    });
    assert.equal(checkout.kind, "succeeded");
    const expired = set({
      payment_status: "expired",
      updated_at: "2026-12-06T10:01:00Z",
      actually_paid: "0",
    });
    const verified = provider.verifyWebhook(Buffer.from(expired), signed(expired));
    assert.equal(verified.kind, "succeeded");
    assert.equal(verified.value.adverseUnfunded, true);
    assert.equal(verified.value.source.apiProfile, "nowpayments-direct-expired-unpaid-v1");
    assert.equal((await payments.ingestVerifiedInput(verified.value)).kind, "succeeded");
    assert.equal(await payments.processInbox(verified.value.inputId), "quarantined");
    let transaction = (await payments.readPurchase("buyer", checkout.value.intentId))
      ?.transactions[0];
    assert.ok(transaction);
    assert.ok(transaction.flags.includes("unfunded_terminal"));
    assert.ok(transaction.flags.includes("pending_adverse"));

    // A later deposit is funded adverse evidence: the transaction is no longer unfunded.
    const late = set({
      payment_status: "partially_paid",
      updated_at: "2026-12-06T10:05:00Z",
      actually_paid: "4",
    });
    const deposit = provider.verifyWebhook(Buffer.from(late), signed(late));
    assert.equal(deposit.kind, "succeeded");
    assert.equal(deposit.value.adverseUnfunded, undefined);
    assert.equal((await payments.ingestVerifiedInput(deposit.value)).kind, "succeeded");
    assert.equal(await payments.processInbox(deposit.value.inputId), "quarantined");
    transaction = (await payments.readPurchase("buyer", checkout.value.intentId))?.transactions[0];
    assert.ok(transaction);
    assert.ok(transaction.flags.includes("pending_adverse"));
    assert.ok(!transaction.flags.includes("unfunded_terminal"));

    // The flag never comes back once funds were seen.
    const again = set({
      payment_status: "expired",
      updated_at: "2026-12-06T10:06:00Z",
      actually_paid: "0",
    });
    const replayed = provider.verifyWebhook(Buffer.from(again), signed(again));
    assert.equal(replayed.kind, "succeeded");
    assert.equal((await payments.ingestVerifiedInput(replayed.value)).kind, "succeeded");
    await payments.processInbox(replayed.value.inputId);
    transaction = (await payments.readPurchase("buyer", checkout.value.intentId))?.transactions[0];
    assert.ok(transaction);
    assert.ok(!transaction.flags.includes("unfunded_terminal"));
  } finally {
    payments.stop();
    await payments.drain();
  }
  for (const changes of [
    { actually_paid: "0.01" },
    {},
    { actually_paid: "0", payin_hash: "incoming-transaction" },
    { payment_status: "refunded", actually_paid: "0" },
  ]) {
    const body = JSON.stringify({
      payment_id: "p-1050",
      payment_status: "expired",
      updated_at: "2026-12-06T10:01:00Z",
      ...changes,
    });
    const verified = createNowPaymentsProvider({
      scope: paymentScope,
      apiKey: "synthetic-provider",
      transport: unexpected,
      webhook: { endpointId: "destination", secret: ipnSecret },
    }).verifyWebhook(Buffer.from(body), signed(body));
    assert.equal(verified.kind, "succeeded");
    assert.notEqual(verified.value.adverseTransactionRef, undefined, JSON.stringify(changes));
    assert.equal(verified.value.adverseUnfunded, undefined, JSON.stringify(changes));
  }
});

// A late deposit after an unpaid expiry can first show up as an ordinary in-flight read. The
// unfunded flag lets a consumer release the order, so that read must withdraw it.
void test("an in-flight read after an unpaid expiry withdraws the unfunded flag", async () => {
  const { payments, provider, reads, set } = syntheticDirect();
  try {
    const checkout = await payments.startPurchase({
      buyerId: "buyer",
      offerId: "fixed",
      requestKey: "late-deposit",
    });
    assert.equal(checkout.kind, "succeeded");
    const expired = set({
      payment_status: "expired",
      updated_at: "2026-12-06T10:01:00Z",
      actually_paid: "0",
    });
    const verified = provider.verifyWebhook(Buffer.from(expired), signed(expired));
    assert.equal(verified.kind, "succeeded");
    assert.equal((await payments.ingestVerifiedInput(verified.value)).kind, "succeeded");
    assert.equal(await payments.processInbox(verified.value.inputId), "quarantined");
    let transaction = (await payments.readPurchase("buyer", checkout.value.intentId))
      ?.transactions[0];
    assert.ok(transaction?.flags.includes("unfunded_terminal") === true);

    set({ payment_status: "confirming", updated_at: "2026-12-06T10:05:00Z", actually_paid: "4" });
    assert.equal(
      (await payments.refreshPurchase("buyer", checkout.value.intentId)).kind,
      "succeeded",
    );
    assert.equal(reads(), 1);
    transaction = (await payments.readPurchase("buyer", checkout.value.intentId))?.transactions[0];
    assert.ok(transaction);
    assert.ok(!transaction.flags.includes("unfunded_terminal"));
    assert.ok(transaction.flags.includes("pending_adverse"));
    assert.equal(transaction.completion, undefined);

    // The withdrawal is final: the same unpaid expiry seen again does not restore the flag.
    const again = set({
      payment_status: "expired",
      updated_at: "2026-12-06T10:06:00Z",
      actually_paid: "0",
    });
    const replayed = provider.verifyWebhook(Buffer.from(again), signed(again));
    assert.equal(replayed.kind, "succeeded");
    assert.equal((await payments.ingestVerifiedInput(replayed.value)).kind, "succeeded");
    await payments.processInbox(replayed.value.inputId);
    transaction = (await payments.readPurchase("buyer", checkout.value.intentId))?.transactions[0];
    assert.ok(transaction);
    assert.ok(!transaction.flags.includes("unfunded_terminal"));
  } finally {
    payments.stop();
    await payments.drain();
  }
});
