import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { captureSandboxPayment, createSandboxCase } from "../capture-nowpayments-sandbox.ts";

const input = {
  base: "https://api-sandbox.nowpayments.io/v1",
  apiKey: "synthetic-key-not-for-publication",
  paymentId: "9007199254740993",
  merchantScope: "a0-test",
};

test("sandbox GET captures exact numeric lexemes without granting or logging credentials", async () => {
  const raw =
    '{"payment_id":9007199254740993,"invoice_id":"42","payment_status":"finished","price_amount":10.00,"actually_paid":9.999999999999999999,"actually_paid_at_fiat":null,"order_id":"synthetic-order","pay_address":"PRIVATE","api_key":"synthetic-key-not-for-publication"}';
  let calls = 0;
  const report = await captureSandboxPayment(input, async (url, options) => {
    calls += 1;
    assert.equal(url, `${input.base}/payment/${input.paymentId}`);
    assert.equal(options?.method, "GET");
    assert.equal(options?.redirect, "error");
    assert.equal(new Headers(options?.headers).get("x-api-key"), input.apiKey);
    assert.ok(options?.signal);
    return new Response(raw, { status: 200 });
  });
  assert.equal(calls, 1);
  assert.equal(report.qualification, "NOT_QUALIFIED");
  assert.equal(report.responseSha256, createHash("sha256").update(raw).digest("hex"));
  assert.ok("fields" in report);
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

test("invalid environment and path inputs fail before transport", async () => {
  const unexpected: typeof fetch = async () => assert.fail("Unexpected network call");
  for (const base of [
    "https://api.nowpayments.io/v1",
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

test("HTTP errors remain unqualified and response bodies are not disclosed", async () => {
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

test("invalid or oversized successful bodies do not become observations", async () => {
  for (const body of ["not JSON", "[]", "42", "null", "x".repeat(256 * 1024 + 1)]) {
    await assert.rejects(captureSandboxPayment(input, async () => new Response(body)));
  }
});

test("credential echoed in an allowlisted field is never emitted", async () => {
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

test("explicit sandbox payment sends one synthetic case and retains exact evidence", async () => {
  let calls = 0;
  const report = await createSandboxCase(createInput, async (url, options) => {
    calls += 1;
    assert.equal(url, `${input.base}/payment`);
    assert.equal(options?.method, "POST");
    assert.equal(options?.redirect, "error");
    assert.equal(new Headers(options?.headers).get("content-type"), "application/json");
    assert.equal(
      options?.body,
      '{"price_amount":10,"price_currency":"usd","pay_currency":"usdttrc20","order_id":"a0-case-1","case":"partially_paid"}',
    );
    return new Response('{"payment_id":9007199254740993,"payment_status":"partially_paid"}', {
      status: 201,
    });
  });
  assert.equal(calls, 1);
  assert.equal(report.qualification, "NOT_QUALIFIED");
  assert.ok("fields" in report);
  assert.deepEqual(report.fields["payment_id"], { kind: "number", value: "9007199254740993" });
  assert.equal(JSON.stringify(report).includes(createInput.orderId), false);
});

test("invoice creation preserves invoice identity, without a simulated payment claim", async () => {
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
  assert.ok("fields" in report);
  assert.deepEqual(report.fields["id"], { kind: "number", value: "42" });
  assert.deepEqual(report.fields["payment_id"], { kind: "missing" });
  assert.equal(report.qualification, "NOT_QUALIFIED");
});

test("sandbox mutation refuses unsafe input and never retries an uncertain response", async () => {
  const unexpected: typeof fetch = async () => assert.fail("Unexpected network call");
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
