import { createHash } from "node:crypto";
import type {
  ExactTime,
  Money,
  Observation,
  PaymentOperation,
  PaymentScope,
  PaymentState,
} from "./model.js";

function canonicalValue(input: unknown): unknown {
  if (input === null || typeof input === "string" || typeof input === "boolean") {
    return input;
  }
  if (typeof input === "number" && Number.isFinite(input)) {
    return input;
  }
  if (Array.isArray(input)) {
    return input.map(canonicalValue);
  }
  if (typeof input === "object") {
    return Object.fromEntries(
      Object.entries(input)
        .filter(([, item]) => item !== undefined)
        .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, item]) => [key, canonicalValue(item)]),
    );
  }
  throw new TypeError("Value is not canonical JSON");
}
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalValue(value));
}
export function digest(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}
/** rawSha256 hashes exact provider bytes or text, unlike `digest`, which hashes canonical JSON. */
export function rawSha256(value: Uint8Array | string): string {
  return createHash("sha256").update(value).digest("hex");
}
export function scopeKey(scope: PaymentScope): string {
  return canonicalJson([
    scope.applicationId,
    scope.provider,
    scope.paymentAccountId,
    scope.environment,
  ]);
}
/** One completion per provider transaction, whatever classifies it. */
export function completionFactId(scope: PaymentScope, transactionRef: string): string {
  return digest([
    scope.provider,
    scope.paymentAccountId,
    scope.environment,
    transactionRef,
    "completion",
  ]);
}
export function sameScope(a: PaymentScope, b: PaymentScope): boolean {
  return scopeKey(a) === scopeKey(b);
}
export function assertScope(scope: unknown): asserts scope is PaymentScope {
  if (
    scope === null ||
    typeof scope !== "object" ||
    !("applicationId" in scope) ||
    !("provider" in scope) ||
    !("paymentAccountId" in scope) ||
    !("environment" in scope)
  ) {
    throw new TypeError("Invalid payment scope");
  }
  for (const field of [scope.applicationId, scope.provider, scope.paymentAccountId]) {
    assertIdentifier(field);
  }
  if (scope.environment !== "sandbox" && scope.environment !== "production") {
    throw new TypeError("Invalid environment");
  }
}
export function assertIdentifier(value: unknown): asserts value is string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 256 ||
    Array.from(value).some((character) => character.charCodeAt(0) < 32)
  ) {
    throw new TypeError("Invalid bounded identifier");
  }
}
export function money(currency: string, minorUnits: string): Money {
  if (
    !/^[A-Z]{3}$/u.test(currency) ||
    !/^-?(0|[1-9][0-9]{0,77})$/u.test(minorUnits) ||
    minorUnits === "-0"
  ) {
    throw new TypeError("Invalid exact money");
  }
  return Object.freeze({ currency, minorUnits });
}
export function addMoney(a: Money, b: Money): Money {
  money(a.currency, a.minorUnits);
  money(b.currency, b.minorUnits);
  if (a.currency !== b.currency) {
    throw new TypeError("Cannot add different currencies");
  }
  return money(a.currency, (BigInt(a.minorUnits) + BigInt(b.minorUnits)).toString());
}
/** Exact RFC3339 ordering, preserving 0..9 fractional digits; leap seconds are unsupported. */
export function exactTime(input: string): ExactTime {
  const match =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/u.exec(
      input,
    );
  if (!match) {
    throw new TypeError("Unsupported RFC3339 timestamp");
  }
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, fractionText, zone] =
    match;
  const year = Number(yearText),
    month = Number(monthText),
    day = Number(dayText),
    hour = Number(hourText),
    minute = Number(minuteText),
    second = Number(secondText);
  if (hour > 23 || minute > 59 || second > 59 || month < 1 || month > 12 || day < 1 || day > 31) {
    throw new TypeError("Invalid timestamp component");
  }
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, 0);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new TypeError("Invalid calendar date");
  }
  let offset = 0;
  if (zone !== "Z" && zone !== undefined) {
    const zh = Number(zone.slice(1, 3)),
      zm = Number(zone.slice(4, 6));
    if (zh > 23 || zm > 59 || zone === "-00:00") {
      throw new TypeError("Invalid or unknown timezone");
    }
    offset = (zh * 3600 + zm * 60) * (zone[0] === "+" ? 1 : -1);
  }
  return Object.freeze({
    original: input,
    seconds: (BigInt(date.getTime() / 1000) - BigInt(offset)).toString(),
    fraction: (fractionText ?? "").padEnd(9, "0"),
  });
}
export function compareTime(a: string, b: string): -1 | 0 | 1 {
  const x = exactTime(a),
    y = exactTime(b),
    xs = BigInt(x.seconds),
    ys = BigInt(y.seconds);
  if (xs !== ys) {
    return xs < ys ? -1 : 1;
  }
  return x.fraction === y.fraction ? 0 : x.fraction < y.fraction ? -1 : 1;
}
export function createEmptyPaymentState(): PaymentState {
  return {
    revision: 0,
    recoveryFenced: false,
    intents: {},
    operations: {},
    requestKeys: {},
    bindings: {},
    subscriptionBindings: {},
    reclassifications: {},
    transactions: {},
    subscriptions: {},
    versionEvidence: {},
    inbox: {},
    evidence: {},
    deliveries: {},
    consumers: [],
    scans: {},
    issues: [],
  };
}

function operationCommand(operation: PaymentOperation) {
  return {
    operationId: operation.operationId,
    kind: operation.kind,
    buyerId: operation.buyerId,
    requestKey: operation.requestKey,
    fingerprint: operation.fingerprint,
    intentId: operation.intentId,
    subscriptionBindingId: operation.subscriptionBindingId,
    providerSubscriptionRef: operation.providerSubscriptionRef,
    timing: operation.timing,
    planChange: operation.planChange,
  };
}
/** Mutable lifecycle commits cannot change the immutable command or its external subject. */
export function sameOperationCommand(a: PaymentOperation, b: PaymentOperation): boolean {
  return canonicalJson(operationCommand(a)) === canonicalJson(operationCommand(b));
}

/** Per-version certified summary bound; immutable receipts remain separately retained in custody. */
export const MAX_OBJECT_VERSION_EVIDENCE_BYTES = 262_144;
export function objectVersionKey(observation: Observation): string | undefined {
  if (observation.kind === "unsupported") {
    return undefined;
  }
  const time = exactTime(observation.version);
  const entityRef =
    observation.kind === "transaction"
      ? observation.transactionRef
      : observation.kind === "subscription"
        ? observation.subscriptionRef
        : observation.adjustmentRef;
  return canonicalJson([observation.kind, entityRef, time.seconds, time.fraction]);
}
