import { DurableObject } from "cloudflare:workers";
import { InfraContractError, privateJson, readBoundedJson } from "../lib/infra/contracts";
import { recordSafeTelemetry } from "../lib/infra/safe-observability";

const HOST = "audit.internal";
const OPAQUE_REF = /^[A-Za-z0-9_-]{8,128}$/;
const TOKEN = /^[a-z][a-z0-9_.-]{1,63}$/;
const PURPOSE = new Set(["casework", "support", "privacy", "security", "legal", "operations"]);

type Secret = { get(): Promise<string> };
type Metrics = { writeDataPoint(point: { blobs?: string[]; doubles?: number[]; indexes?: string[] }): void };
type AuditNamespace = { jurisdiction(name: "eu"): { getByName(name: string): { append(event: AuditEvent): Promise<string> } } };
type AuditEnv = {
  AUDIT_CHAIN: AuditNamespace;
  AUDIT_HMAC_KEY: Secret;
  AUDIT_METRICS?: Metrics;
};

type AuditEvent = Readonly<{
  schemaVersion: 1;
  eventId: string;
  actorRef: string;
  purpose: string;
  capability: string;
  action: string;
  targetType: string;
  targetRef: string;
  occurredAt: string;
  release: string;
}>;

function parseAuditEvent(value: unknown): AuditEvent {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new InfraContractError("INVALID_REQUEST");
  const record = value as Record<string, unknown>;
  const expected = ["schemaVersion", "eventId", "actorRef", "purpose", "capability", "action", "targetType", "targetRef", "occurredAt", "release"];
  if (Object.keys(record).length !== expected.length || expected.some((key) => !(key in record))) {
    throw new InfraContractError("INVALID_REQUEST");
  }
  if (
    record.schemaVersion !== 1
    || typeof record.eventId !== "string" || !OPAQUE_REF.test(record.eventId)
    || typeof record.actorRef !== "string" || !OPAQUE_REF.test(record.actorRef)
    || typeof record.purpose !== "string" || !PURPOSE.has(record.purpose)
    || typeof record.capability !== "string" || !TOKEN.test(record.capability)
    || typeof record.action !== "string" || !TOKEN.test(record.action)
    || typeof record.targetType !== "string" || !TOKEN.test(record.targetType)
    || typeof record.targetRef !== "string" || !OPAQUE_REF.test(record.targetRef)
    || typeof record.release !== "string" || !OPAQUE_REF.test(record.release)
    || typeof record.occurredAt !== "string"
  ) throw new InfraContractError("INVALID_REQUEST");
  const occurredAtMs = Date.parse(record.occurredAt);
  if (
    !Number.isFinite(occurredAtMs)
    || new Date(occurredAtMs).toISOString() !== record.occurredAt
    || Math.abs(Date.now() - occurredAtMs) > 300_000
  ) {
    throw new InfraContractError("INVALID_REQUEST");
  }
  return record as AuditEvent;
}

function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export class AuditChain extends DurableObject<AuditEnv> {
  private readonly initialized: Promise<void>;

  constructor(ctx: DurableObjectState, env: AuditEnv) {
    super(ctx, env);
    this.initialized = this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(
        "CREATE TABLE IF NOT EXISTS audit_events (sequence INTEGER PRIMARY KEY AUTOINCREMENT, event_id TEXT UNIQUE NOT NULL, occurred_at TEXT NOT NULL, canonical TEXT NOT NULL, previous_hash TEXT NOT NULL, event_hash TEXT NOT NULL)",
      );
    });
  }

  async append(event: AuditEvent): Promise<string> {
    await this.initialized;
    if (this.ctx.id.jurisdiction !== "eu") throw new Error("EU_JURISDICTION_REQUIRED");
    const canonical = JSON.stringify(event);
    const duplicate = [...this.ctx.storage.sql.exec<{ canonical: string; event_hash: string }>(
      "SELECT canonical, event_hash FROM audit_events WHERE event_id = ? LIMIT 1", event.eventId,
    )][0];
    if (duplicate) {
      if (duplicate.canonical !== canonical) throw new Error("AUDIT_EVENT_ID_COLLISION");
      return duplicate.event_hash;
    }
    const previous = [...this.ctx.storage.sql.exec<{ event_hash: string }>(
      "SELECT event_hash FROM audit_events ORDER BY sequence DESC LIMIT 1",
    )][0]?.event_hash ?? "0".repeat(64);
    const secret = await this.env.AUDIT_HMAC_KEY.get();
    if (secret.length < 32) throw new Error("AUDIT_KEY_INVALID");
    const key = await crypto.subtle.importKey(
      "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
    );
    const digest = hex(await crypto.subtle.sign(
      "HMAC", key, new TextEncoder().encode(`${previous}\n${canonical}`),
    ));
    this.ctx.storage.sql.exec(
      "INSERT INTO audit_events (event_id, occurred_at, canonical, previous_hash, event_hash) VALUES (?, ?, ?, ?, ?)",
      event.eventId, event.occurredAt, canonical, previous, digest,
    );
    return digest;
  }
}

export default {
  async fetch(request: Request, env: AuditEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.hostname !== HOST || url.pathname !== "/v1/audit/events") return privateJson("NOT_FOUND", 404);
    if (request.method !== "POST") return privateJson("METHOD_NOT_ALLOWED", 405);
    try {
      const event = parseAuditEvent(await readBoundedJson(request, 4_096));
      const partition = event.occurredAt.slice(0, 10);
      const receipt = await env.AUDIT_CHAIN.jurisdiction("eu").getByName(partition).append(event);
      recordSafeTelemetry(env.AUDIT_METRICS, { service: "audit", event: "append", result: "ok" });
      return privateJson("APPENDED", 201, { receipt });
    } catch (error) {
      const invalid = error instanceof InfraContractError;
      recordSafeTelemetry(env.AUDIT_METRICS, {
        service: "audit", event: "append", result: invalid ? "rejected" : "unavailable",
        errorCode: invalid ? "invalid_request" : "internal",
      });
      return privateJson(invalid ? "INVALID_REQUEST" : "AUDIT_UNAVAILABLE", invalid ? 400 : 503);
    }
  },
} satisfies ExportedHandler<AuditEnv>;
