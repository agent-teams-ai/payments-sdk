import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { captureSandboxPayment } from "../capture-nowpayments-sandbox.ts";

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
    captureSandboxPayment(input, async () =>
      new Response(JSON.stringify({ payment_status: input.apiKey })),
    ),
    /Credential appeared/u,
  );
});
