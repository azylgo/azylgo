/**
 * One clock and one format for every timestamp the database compares.
 *
 * D1 renders `CURRENT_TIMESTAMP` as `YYYY-MM-DD HH:MM:SS` in UTC. SQLite then
 * compares such columns as plain strings. An ISO-8601 value written from the
 * Worker (`2026-09-04T10:15:00.000Z`) is therefore *not* comparable with it:
 * `"T"` sorts after `" "`, so an ISO expiry always looks later than every
 * same-day `CURRENT_TIMESTAMP` and always looks earlier than the next day's.
 * A lease or approval window written that way never expires on the day it was
 * issued and expires the instant the UTC date rolls over.
 *
 * Consequential windows - review leases, four-eye approvals, collaboration
 * grants - must therefore be derived from the database clock, or normalized
 * into the database format before they are stored.
 */

/** The exact shape SQLite writes and compares. */
export const SQL_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

/**
 * A bound `datetime(CURRENT_TIMESTAMP, ?)` modifier. Deriving the deadline
 * inside SQL keeps writes and comparisons on the same clock, so Worker/D1
 * skew cannot extend a privileged window.
 */
export function sqlDeadlineModifier(
  amount: number,
  unit: "minutes" | "hours" | "days",
): string {
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new Error("SQL_DEADLINE_INTERVAL_INVALID");
  }
  return `+${amount} ${unit}`;
}

/** Renders an instant in the database format so SQL comparisons stay valid. */
export function toSqlTimestamp(value: Date | number | string): string {
  const timestamp = value instanceof Date
    ? value.getTime()
    : typeof value === "number" ? value : Date.parse(value);
  if (!Number.isFinite(timestamp)) throw new Error("SQL_TIMESTAMP_INVALID");
  return new Date(timestamp).toISOString().replace("T", " ").slice(0, 19);
}

/**
 * Reads a database timestamp as UTC. `Date.parse` treats the space-separated
 * form as *local* time, which silently shifts every comparison by the host
 * offset, so the zone is made explicit here.
 */
export function parseSqlTimestamp(value: string): number {
  if (SQL_TIMESTAMP_PATTERN.test(value)) return Date.parse(`${value.replace(" ", "T")}Z`);
  return Date.parse(value);
}
