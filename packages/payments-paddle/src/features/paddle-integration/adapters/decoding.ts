import { assertIdentifier, compareTime, exactTime, money } from "@agent-teams/payments-core";
import type {
  BillingCycle,
  Field,
  Money,
  Period,
  ProrationTerms,
} from "@agent-teams/payments-core";

/** Field-level decoding shared by the Paddle observation decoders. A thrown TypeError marks
 * the enclosing field unknown; it never falls back to a guessed value. */
export type RecordValue = Record<string, unknown>;
export type Mode = "raw" | "mapped";

export const unknown = <T>(): Field<T> => ({ presence: "unknown" });
export const known = <T>(value: T, assumed = false): Field<T> =>
  assumed
    ? { presence: "known", value, provenance: "schema_assumed_null" }
    : { presence: "known", value, provenance: "observed" };
export const record = (value: unknown): RecordValue => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError("Expected object");
  }
  return value as RecordValue;
};
export const text = (value: unknown): string => {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError("Expected string");
  }
  return value;
};
export const id = (value: unknown): string => {
  const result = text(value);
  assertIdentifier(result);
  return result;
};
export const timestamp = (value: unknown): string => {
  const result = text(value);
  exactTime(result);
  return result;
};
export const array = (value: unknown): unknown[] => {
  if (!Array.isArray(value)) {
    throw new TypeError("Expected array");
  }
  return value as unknown[];
};
export const get = (value: RecordValue, mode: Mode, raw: string, mapped: string): unknown =>
  value[mode === "raw" ? raw : mapped];
export const field = <T>(read: () => T): Field<T> => {
  try {
    return known(read());
  } catch {
    return unknown();
  }
};

export function nullable<T>(
  value: unknown,
  mode: Mode,
  schemaAssumption: boolean,
  decode: (input: unknown) => T,
): Field<T | null> {
  if (value === null) {
    return mode === "raw" ? known(null) : schemaAssumption ? known(null, true) : unknown();
  }
  return field(() => decode(value));
}
export function positiveInteger(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new TypeError("Expected positive integer");
  }
  return value;
}
/** A credit line for a removed item carries a negative quantity; zero is never a line. */
export function lineQuantity(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value === 0) {
    throw new TypeError("Expected nonzero integer");
  }
  return value;
}
export function period(value: unknown, mode: Mode): Period {
  const item = record(value),
    startsAt = timestamp(get(item, mode, "starts_at", "startsAt")),
    endsAt = timestamp(get(item, mode, "ends_at", "endsAt"));
  if (compareTime(startsAt, endsAt) >= 0) {
    throw new TypeError("Invalid period");
  }
  return { startsAt, endsAt };
}
export function currency(value: unknown): string {
  const result = text(value);
  money(result, "0");
  return result;
}
export function exactMoney(value: unknown, code: string, signed = false): Money {
  const result = money(code, text(value));
  if (!signed && result.minorUnits.startsWith("-")) {
    throw new TypeError("Negative commercial total");
  }
  return result;
}
/** A credit line is wholly non-positive and a charge line wholly non-negative. */
export function lineMoney(value: unknown, code: string, credit: boolean): Money {
  const result = exactMoney(value, code, credit);
  if (credit && BigInt(result.minorUnits) > 0n) {
    throw new TypeError("Positive credit line");
  }
  return result;
}
/** The rate and interval Paddle prorated a non-null proration object over. */
export function prorationTerms(value: unknown, mode: Mode): ProrationTerms {
  const item = record(value),
    rate = text(item["rate"]);
  if (!/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/u.test(rate)) {
    throw new TypeError("Invalid proration rate");
  }
  return { rate, period: period(get(item, mode, "billing_period", "billingPeriod"), mode) };
}
export function proration(value: unknown, mode: Mode): Field<boolean> {
  if (value === null) {
    return known(false, mode === "mapped");
  }
  return field(() => {
    prorationTerms(value, mode);
    return true;
  });
}
export function billingCycle(value: unknown, mode: Mode): Field<BillingCycle | null> {
  return nullable(value, mode, true, (current) => {
    const cycle = record(current);
    return { interval: text(cycle["interval"]), frequency: positiveInteger(cycle["frequency"]) };
  });
}
export function nonTrial(value: unknown, mode: Mode): Field<boolean> {
  if (value === null) {
    return known(false, mode === "mapped");
  }
  return field(() => {
    const item = record(value);
    text(item["interval"]);
    positiveInteger(item["frequency"]);
    if (typeof get(item, mode, "requires_payment_method", "requiresPaymentMethod") !== "boolean") {
      throw new TypeError("Invalid trial payment-method requirement");
    }
    return true;
  });
}
