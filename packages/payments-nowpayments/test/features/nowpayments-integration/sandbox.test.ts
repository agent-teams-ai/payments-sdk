import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  captureSandboxInvoicePayments,
  captureSandboxPayment,
  createSandboxCase,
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
    /synthetic/u,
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

void test("unqualified IPN variants fail closed instead of guessing canonicalization", () => {
  for (const body of [
    '{"payment_id":"p1","payment_id":"p2"}',
    '{"price_amount":9007199254740993}',
    '{"price_amount":10.00}',
    '{"fee":{"amount":1}}',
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
  assert.deepEqual(result.payments[0]?.["actually_paid"], {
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
