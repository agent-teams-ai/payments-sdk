import type { JsonValue, PaymentOperation } from "../domain/model.js";
import type {
  OperationCommit,
  OperationInput,
  OperationResult,
  ReductionInput,
} from "./models/payment-models.js";
import { planChangeDispatch, type PlanChangeDispatch } from "../domain/plan-change.js";
import type { PaymentRuntimeContext } from "./runtime-context.js";
import { unavailable } from "./runtime-context.js";
import { subscriptionAuthority } from "./authority.js";
import { operationCommit, toResult } from "./outcomes.js";

/** Fields a subscription command adds to its dispatch marker. */
export type DispatchMarker = Readonly<{
  marker: Pick<OperationCommit, "expectedReadSet" | "subscriptionBinding">;
}>;

/** Plan-change preconditions read only the freshly acquired authority working set. */
function preparePlanChange(
  authority: ReductionInput,
  operation: PaymentOperation,
  now: string,
): PlanChangeDispatch | undefined {
  if (operation.kind !== "plan_change") {
    return;
  }
  const bindingId = operation.subscriptionBindingId ?? "",
    ref = operation.providerSubscriptionRef ?? "";
  return planChangeDispatch(
    authority.state.subscriptionBindings[bindingId],
    authority.state.subscriptions[ref],
    operation,
    now,
  );
}

/** A refused precondition is a durable answer, not a deferred command: the job runner must never
 * dispatch it later, for example once a past-due subscription recovers. Nothing was sent. */
async function refusePrepared(
  ctx: PaymentRuntimeContext,
  input: OperationInput,
  refusal: Extract<PlanChangeDispatch, { kind: "refused" }>,
): Promise<OperationResult<JsonValue>> {
  const operation = structuredClone(input.operation);
  operation.state = "rejected";
  operation.result = {
    kind: "rejected",
    code: refusal.code,
    ...(refusal.retryAt === undefined ? {} : { retryAt: refusal.retryAt }),
  };
  operation.revision += 1;
  const committed = await ctx.store.commitOperation(ctx.scope, operationCommit(input, operation));
  if (committed.kind === "committed") {
    return toResult(operation);
  }
  return committed.kind === "recovery_fenced"
    ? unavailable
    : { kind: "pending", operationId: operation.operationId };
}

/** Acquires fresh authority for a subscription command. Its read set guards the dispatch marker,
 * and a plan change is recorded on the binding in that same commit, so reduction can recognize
 * the provider's charge before the provider call returns. */
export async function subscriptionDispatch(
  ctx: PaymentRuntimeContext,
  input: OperationInput,
): Promise<OperationResult<JsonValue> | DispatchMarker> {
  if (input.operation.kind === "purchase") {
    return { marker: {} };
  }
  const authority = await subscriptionAuthority(ctx, input.operation);
  if (authority.kind !== "succeeded") {
    return authority;
  }
  const planChange = preparePlanChange(authority.value, input.operation, ctx.now());
  if (planChange?.kind === "refused") {
    return refusePrepared(ctx, input, planChange);
  }
  return {
    marker: {
      expectedReadSet: authority.value.expected,
      ...(planChange ? { subscriptionBinding: planChange.binding } : {}),
    },
  };
}
