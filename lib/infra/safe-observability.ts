const SERVICE = /^(staff|processing|maintenance|notifications|audit|private-ai)$/;
const EVENT = /^(request|queue|workflow|alarm|delivery|append|capability)$/;
const RESULT = /^(ok|rejected|retry|unavailable)$/;
const ERROR_CODE = /^(none|invalid_request|unauthorized|dependency|internal)$/;

type Metrics = {
  writeDataPoint(point: {
    blobs?: string[];
    doubles?: number[];
    indexes?: string[];
  }): void;
};

export type SafeTelemetry = Readonly<{
  service: string;
  event: string;
  result: string;
  errorCode?: string;
  durationMs?: number;
}>;

export function recordSafeTelemetry(metrics: Metrics | undefined, input: SafeTelemetry): void {
  if (!SERVICE.test(input.service) || !EVENT.test(input.event) || !RESULT.test(input.result)) return;
  const errorCode = input.errorCode && ERROR_CODE.test(input.errorCode) ? input.errorCode : "none";
  const duration = Number.isFinite(input.durationMs)
    ? Math.min(60_000, Math.max(0, Math.round(input.durationMs ?? 0)))
    : 0;
  metrics?.writeDataPoint({
    indexes: [input.service],
    blobs: [input.event, input.result, errorCode],
    doubles: [duration],
  });
  console.log(JSON.stringify({
    event: input.event,
    service: input.service,
    result: input.result,
    errorCode,
    durationMs: duration,
  }));
}
