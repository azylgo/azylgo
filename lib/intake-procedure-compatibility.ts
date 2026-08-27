import type { IntakeR1ProtectionAnswer } from "./intake-r1";

export type VersionedProcedureStatus = Readonly<{
  version: number;
  protectionAccepted: IntakeR1ProtectionAnswer | null;
  procedureStatus: IntakeR1ProtectionAnswer | null;
  procedureStatusVersion: number | null;
}>;

/**
 * A pre-0023 Worker only writes protection_accepted while still incrementing
 * the row version. The version marker lets the new Worker recognize that a
 * later legacy write superseded procedure_status after an automated rollback.
 */
export function resolveVersionedProcedureStatus(
  row: VersionedProcedureStatus,
): IntakeR1ProtectionAnswer | null {
  return row.procedureStatus !== null
    && row.procedureStatusVersion === row.version
    ? row.procedureStatus
    : row.protectionAccepted;
}
