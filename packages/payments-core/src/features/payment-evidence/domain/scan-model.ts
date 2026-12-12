/** Fixed event windows are exclusive and must overlap; each required type has its own scan. */
export type ReconciliationQuery =
  | Readonly<{
      kind: "events";
      from: string;
      to: string;
      eventType?: string;
      perPage: number;
      purpose: "catch_up" | "retention_sweep";
      queryVersion: string;
    }>
  | Readonly<{
      kind: "adjustments";
      transactionRef: string;
      queryVersion: string;
    }>;
export type ScanReadFailure = Readonly<{
  at: string;
  reason: string;
  after?: string;
  sdkVersion?: string;
  code?: string;
}>;
/** query is optional only for legacy checkpoints, which cannot be resumed without explicit migration. */
export type ScanCheckpoint = {
  scanId: string;
  epoch: string;
  queryFingerprint: string;
  query?: ReconciliationQuery;
  after?: string;
  status: "running" | "complete" | "gap";
  issue?: string;
  failureCount?: number;
  lastFailure?: ScanReadFailure;
};
