import { sha256Hex } from "./canonical.mjs";
import { RuntimeError } from "./errors.mjs";

const ALLOWED_FIELDS = new Set([
  "service",
  "event",
  "result",
  "errorCode",
  "jobIdHash",
  "operation",
  "manifestId",
  "runtimeStage",
  "durationMs",
  "queueDepth",
]);

const ALLOWED_STRING = /^[A-Za-z0-9_.:-]{1,160}$/;

export function hashJobId(jobId) {
  return sha256Hex(jobId).slice(0, 24);
}

export function safeLogRecord(event, fields = {}, now = new Date()) {
  if (!ALLOWED_STRING.test(event)) throw new RuntimeError("UNSAFE_LOG_EVENT");
  const record = { timestamp: now.toISOString(), event };
  for (const [key, value] of Object.entries(fields)) {
    if (!ALLOWED_FIELDS.has(key)) throw new RuntimeError("UNSAFE_LOG_FIELD");
    if (typeof value === "number") {
      if (!Number.isFinite(value) || value < 0) throw new RuntimeError("UNSAFE_LOG_VALUE");
    } else if (typeof value !== "string" || !ALLOWED_STRING.test(value)) {
      throw new RuntimeError("UNSAFE_LOG_VALUE");
    }
    record[key] = value;
  }
  return record;
}

export function createContentFreeLogger(write = (line) => process.stdout.write(line + "\n")) {
  return Object.freeze({
    emit(event, fields = {}) {
      write(JSON.stringify(safeLogRecord(event, fields)));
    },
  });
}
