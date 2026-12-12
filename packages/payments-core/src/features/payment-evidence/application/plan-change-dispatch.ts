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

type Refusal = Extract<OperationResult<never>, { kind: "rejected" | "unsupported" }>;

/** A refused plan change is a durable answer, not a deferred command: the job runner must never
 * dispatch it later, for example once a past-due subscription recovers or a failed authority
 * read succeeds. Nothing was sent. */
async function refusePrepared(
  ctx: PaymentRuntimeContext,
  input: OperationInput,
  refusal: Refusal,
): Promise<OperationResult<JsonValue>> {
  const operation = structuredClone(input.operation);
  operation.state = "rejected";
  operation.result =
    refusal.kind === "unsupported"
      ? { kind: "unsupported", capability: refusal.capability }
      : {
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
    // A plan change answers once. Leaving it prepared after a refusal would let the job runner
    // charge the buyer later, after the Host already showed that the change did not happen.
    return input.operation.kind === "plan_change" &&
      (authority.kind === "rejected" || authority.kind === "unsupported")
      ? refusePrepared(ctx, input, authority)
      : authority;
  }
  const planChange = preparePlanChange(authority.value, input.operation, ctx.now());
  if (planChange?.kind === "refused") {
    return refusePrepared(ctx, input, {
      kind: "rejected",
      code: planChange.code,
      ...(planChange.retryAt === undefined ? {} : { retryAt: planChange.retryAt }),
    });
  }
  return {
    marker: {
      expectedReadSet: authority.value.expected,
      ...(planChange ? { subscriptionBinding: planChange.binding } : {}),
    },
  };
}
