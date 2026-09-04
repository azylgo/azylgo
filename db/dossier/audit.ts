import { canonicalJson, opaqueId, sha256Hex } from "@/lib/server/crypto/dossier-envelope";
import { DossierError } from "./errors";
import type { AuthorityContext, DossierPrincipal } from "./types";

const SENSITIVE_METADATA = /(body|content|email|filename|name|note|phone|text|title|value)/i;

function auditMetadata(value: Readonly<Record<string, string | number | boolean | null>>) {
  const entries = Object.entries(value);
  if (entries.length > 24) throw new DossierError("BAD_REQUEST", "Audit metadata is too large.");
  for (const [key, item] of entries) {
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(key) || SENSITIVE_METADATA.test(key)) {
      throw new DossierError("BAD_REQUEST", "Audit metadata contains a forbidden key.");
    }
    if (typeof item === "string" && (item.length > 160 || /[\u0000-\u001F\u007F]/.test(item))) {
      throw new DossierError("BAD_REQUEST", "Audit metadata contains an invalid value.");
    }
  }
  return canonicalJson(value);
}

export async function appendAudit(input: {
  db: D1Database;
  principal: Pick<DossierPrincipal, "kind" | "id">
    | { kind: "system" | "service"; id: string };
  dossierId?: string;
  capability?: string;
  purposeKey?: string;
  action: string;
  targetKind: string;
  targetId?: string;
  targetVersion?: number;
  outcome: "allowed" | "denied" | "succeeded" | "failed";
  requestId: string;
  idempotencyKey?: string;
  authority?: Pick<AuthorityContext, "jitAccessId">;
  approvalId?: string;
  metadata?: Readonly<Record<string, string | number | boolean | null>>;
}) {
  const metadataJson = auditMetadata(input.metadata ?? {});
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const previous = input.dossierId
      ? await input.db.prepare(`SELECT parent.event_hash FROM dossier_audit_events parent
          WHERE parent.dossier_id = ? AND NOT EXISTS (
            SELECT 1 FROM dossier_audit_events child
            WHERE child.dossier_id = parent.dossier_id
              AND child.previous_hash = parent.event_hash
          )
          ORDER BY parent.created_at DESC, parent.id DESC LIMIT 1`
        ).bind(input.dossierId).first<{ event_hash: string }>()
      : await input.db.prepare(`SELECT parent.event_hash FROM dossier_audit_events parent
          WHERE parent.dossier_id IS NULL AND NOT EXISTS (
            SELECT 1 FROM dossier_audit_events child
            WHERE child.dossier_id IS NULL AND child.previous_hash = parent.event_hash
          )
          ORDER BY parent.created_at DESC, parent.id DESC LIMIT 1`
        ).first<{ event_hash: string }>();
    const id = opaqueId("audit");
    const payload = {
      id,
      dossierId: input.dossierId ?? null,
      actorKind: input.principal.kind,
      actorId: input.principal.id,
      capability: input.capability ?? "",
      purposeKey: input.purposeKey ?? "",
      action: input.action,
      targetKind: input.targetKind,
      targetId: input.targetId ?? null,
      targetVersion: input.targetVersion ?? null,
      outcome: input.outcome,
      requestId: input.requestId,
      idempotencyKey: input.idempotencyKey ?? null,
      previousHash: previous?.event_hash ?? null,
      metadata: JSON.parse(metadataJson) as unknown,
    };
    const eventHash = await sha256Hex(canonicalJson(payload));
    try {
      await input.db.prepare(`INSERT INTO dossier_audit_events
        (id, dossier_id, actor_kind, actor_id, capability, purpose_key, action,
         target_kind, target_id, target_version, outcome, request_id, idempotency_key,
         approval_id, jit_access_id, metadata_json, previous_hash, event_hash)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        id,
        input.dossierId ?? null,
        input.principal.kind,
        input.principal.id,
        input.capability ?? "",
        input.purposeKey ?? "",
        input.action,
        input.targetKind,
        input.targetId ?? null,
        input.targetVersion ?? null,
        input.outcome,
        input.requestId,
        input.idempotencyKey ?? null,
        input.approvalId ?? null,
        input.authority?.jitAccessId ?? null,
        metadataJson,
        previous?.event_hash ?? null,
        eventHash,
      ).run();
      return { id, eventHash };
    } catch (error) {
      if (attempt === 3) throw error;
    }
  }
  throw new DossierError("STORAGE_UNAVAILABLE", "The audit event could not be recorded.", 503);
}

export async function recordContentAccess(input: {
  db: D1Database;
  principal: DossierPrincipal;
  dossierId: string;
  resourceKind: string;
  resourceId: string;
  accessKind: "list" | "read" | "preview" | "download" | "export" | "search_reveal";
  purposeKey: string;
  requestId: string;
  capability?: string;
  authority?: Pick<AuthorityContext, "jitAccessId">;
}) {
  const audit = await appendAudit({
    db: input.db,
    principal: input.principal,
    dossierId: input.dossierId,
    capability: input.capability,
    purposeKey: input.purposeKey,
    action: `content.${input.accessKind}`,
    targetKind: input.resourceKind,
    targetId: input.resourceId,
    outcome: "allowed",
    requestId: input.requestId,
    authority: input.authority,
  });
  await input.db.prepare(`INSERT INTO dossier_content_access_events
      (id, dossier_id, audit_event_id, access_kind, resource_kind, resource_id, purpose_key)
    VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    opaqueId("access"), input.dossierId, audit.id, input.accessKind,
    input.resourceKind, input.resourceId, input.purposeKey,
  ).run();
}
