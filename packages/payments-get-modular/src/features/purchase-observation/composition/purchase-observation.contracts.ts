import { defineContract, type CapabilitiesOf } from "@get-modular/assembly";
import type { ReadonlyStore } from "@get-modular/observation";
import type {
  PurchaseProjectionCommands,
  PurchaseProjectionRecord,
  PurchaseProjectionState,
} from "../application/models/projection-models.js";
import type { PurchaseReadPort } from "../application/ports/purchase-reader.js";
import type { PurchaseProjectionOptions } from "./projection-types.js";

export type PurchaseProjectionRenderer = Readonly<{
  render: (state: PurchaseProjectionState) => undefined;
}>;
/** Direct reads are current; rendered updates follow the normal later-task observation contract. */
export type PurchaseProjectionDisplay = Readonly<{ current: () => PurchaseProjectionState }>;

const identity = "agent-teams/payments/observation";
// Contracts whose values carry transaction flags advanced to revision 2 with the 0.6 flag union.
// The reader returns the full `PurchaseRead`, whose provider lines and completion lines gained
// the optional tax split in 0.7, so it is revision 3. The completion summary of the projection
// and the full read carry the classification, so all four advanced once more with `plan_change`.
export const PurchaseReader = defineContract<PurchaseReadPort>()({
  id: `${identity}/reader`,
  revision: 4,
});
export const ProjectionConfiguration = defineContract<PurchaseProjectionOptions>()({
  id: `${identity}/configuration`,
  revision: 1,
});
export const ProjectionView = defineContract<ReadonlyStore<PurchaseProjectionRecord>>()({
  id: `${identity}/view`,
  revision: 3,
});
export const ProjectionCommands = defineContract<PurchaseProjectionCommands>()({
  id: `${identity}/commands`,
  revision: 1,
});
export const ProjectionRenderer = defineContract<PurchaseProjectionRenderer>()({
  id: `${identity}/renderer`,
  revision: 3,
});
export const ProjectionDisplay = defineContract<PurchaseProjectionDisplay>()({
  id: `${identity}/display`,
  revision: 3,
});
export interface PurchaseObservationCapabilities extends CapabilitiesOf<
  | typeof PurchaseReader
  | typeof ProjectionConfiguration
  | typeof ProjectionView
  | typeof ProjectionCommands
  | typeof ProjectionRenderer
  | typeof ProjectionDisplay
> {}
