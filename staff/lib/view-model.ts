import type { StaffMessages, StaffRouteKey } from "../i18n/staff";

export type StaffFieldKey = keyof StaffMessages["fields"] | "status" | "updated" | "due" | "itemsCount";
export type StaffSectionKey = keyof StaffMessages["sections"];

export type StaffDisplayField = {
  key: StaffFieldKey;
  value: string | number;
  dateTime?: string;
};

export type StaffDisplayItem = {
  key: string;
  heading: string;
  fields: StaffDisplayField[];
};

export type StaffDisplaySection = {
  key: string;
  title?: StaffSectionKey;
  items: StaffDisplayItem[];
};

export type StaffViewModel = {
  metrics: StaffDisplayField[];
  sections: StaffDisplaySection[];
};

type UnknownRecord = Record<string, unknown>;

function record(value: unknown): UnknownRecord | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as UnknownRecord
    : null;
}

function bounded(value: unknown): string | number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  if (!normalized) return null;
  return normalized.slice(0, 240);
}

function list(value: unknown) {
  return Array.isArray(value) ? value.map(record).filter((item): item is UnknownRecord => item !== null).slice(0, 500) : [];
}

function first(item: UnknownRecord, keys: readonly string[]) {
  for (const key of keys) {
    const value = bounded(item[key]);
    if (value !== null) return value;
  }
  return null;
}

function joined(item: UnknownRecord, keys: readonly string[]) {
  for (const key of keys) {
    const value = item[key];
    if (Array.isArray(value)) {
      const safe = value.map(bounded).filter((part): part is string | number => part !== null).slice(0, 12);
      if (safe.length) return safe.join(", ");
    }
    const scalar = bounded(value);
    if (scalar !== null) return scalar;
  }
  return null;
}

function field(key: StaffFieldKey, value: string | number | null, dateTime?: string): StaffDisplayField | null {
  if (value === null) return null;
  return { key, value, ...(dateTime ? { dateTime } : {}) };
}

function dateField(key: "updated" | "due" | "created" | "oldest", item: UnknownRecord, names: readonly string[]) {
  const value = first(item, names);
  if (typeof value !== "string") return field(key, value);
  const parsed = new Date(value);
  return field(key, value, Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString());
}

function compact(values: Array<StaffDisplayField | null>) {
  return values.filter((value): value is StaffDisplayField => value !== null);
}

function itemKey(item: UnknownRecord, position: number, prefix: string) {
  return String(first(item, ["id", "dossierId", "dossier_id", "request_id"]) ?? `${prefix}-${position}`);
}

function standardItem(item: UnknownRecord, position: number, prefix: string): StaffDisplayItem {
  const heading = String(first(item, [
    "display_name", "displayName", "title", "name", "action", "review_kind", "kind",
    "model_key", "prompt_key", "schema_key", "rule_key", "locale", "dossierId", "dossier_id", "id",
  ]) ?? itemKey(item, position, prefix));
  return {
    key: itemKey(item, position, prefix),
    heading,
    fields: compact([
      field("id", first(item, ["id", "dossierId", "dossier_id"])),
      field("status", first(item, ["status", "dossierStatus", "attestation_status"])),
      field("kind", first(item, ["kind", "review_kind", "target_kind", "request_kind", "artifact_kind"])),
      field("requiredReviewLevel", first(item, ["requiredReviewLevel", "required_review_level"])),
      field("priority", first(item, ["priority"])),
      field("revision", first(item, ["revision", "dossierRevision", "version"])),
      field("authority", first(record(item.authority) ?? {}, ["kind"])),
      field("capabilities", joined(item, ["capabilities"])),
      field("qualifications", joined(item, ["qualifications"])),
      field("members", first(item, ["member_count", "memberCount"])),
      field("jurisdiction", first(item, ["jurisdiction"])),
      field("action", first(item, ["action"])),
      field("outcome", first(item, ["outcome"])),
      field("actor", first(item, ["actor_kind", "actorKind"])),
      field("target", first(item, ["target_kind", "targetKind"])),
      field("purpose", first(item, ["purpose_key", "purposeKey"])),
      dateField("created", item, ["created_at", "createdAt"]),
      dateField("updated", item, ["updated_at", "updatedAt"]),
      dateField("due", item, ["due_at", "dueAt"]),
    ]),
  };
}

function section(key: string, items: UnknownRecord[], title?: StaffSectionKey): StaffDisplaySection {
  return { key, title, items: items.map((item, position) => standardItem(item, position, key)) };
}

function itemsFrom(payload: unknown, keys: readonly string[] = ["items"]) {
  const object = record(payload);
  if (!object) return [];
  for (const key of keys) {
    const items = list(object[key]);
    if (items.length || Array.isArray(object[key])) return items;
  }
  return [];
}

function queueItem(item: UnknownRecord, position: number, prefix: string): StaffDisplayItem {
  const stage = String(first(item, ["stage", "review_kind"]) ?? prefix);
  const status = first(item, ["status"]);
  return {
    key: itemKey(item, position, prefix),
    heading: status === null ? stage : `${stage} · ${status}`,
    fields: compact([
      field("stage", first(item, ["stage", "review_kind"])),
      field("requiredReviewLevel", first(item, ["required_review_level"])),
      field("status", status),
      field("itemsCount", first(item, ["count"])),
      dateField("oldest", item, ["oldest_created_at"]),
    ]),
  };
}

export function buildStaffViewModel(route: StaffRouteKey, payloads: readonly unknown[]): StaffViewModel {
  if (route === "overview") {
    const health = record(payloads[0]) ?? {};
    const queueCounts = record(health.queues) ?? {};
    const queues = record(payloads[1]) ?? {};
    return {
      metrics: compact([
        field("database", first(health, ["database"])),
        field("processing", first(queueCounts, ["processing"])),
        field("reviews", first(queueCounts, ["reviews"])),
        field("incidents", first(queueCounts, ["incidents"])),
      ]),
      sections: [
        { key: "processing", title: "processingQueue", items: list(queues.processing).map((item, position) => queueItem(item, position, "processing")) },
        { key: "reviews", title: "reviewQueue", items: list(queues.reviews).map((item, position) => queueItem(item, position, "reviews")) },
      ],
    };
  }

  if (route === "governance") {
    const governance = record(payloads[0]) ?? {};
    return {
      metrics: [],
      sections: [
        section("models", list(governance.modelReleases), "modelReleases"),
        section("prompts", list(governance.promptReleases), "promptReleases"),
        section("schemas", list(governance.schemaReleases), "schemaReleases"),
        section("rules", list(governance.legalRules), "legalRules"),
        section("locales", list(governance.localizationReleases), "localizationReleases"),
      ],
    };
  }

  const aliases: Partial<Record<StaffRouteKey, readonly string[]>> = {
    privacyDeletions: ["items", "requests", "deletions"],
    aiRuntime: ["items", "releases", "models", "runtimes"],
    localization: ["items", "localizationReleases", "releases"],
  };
  return {
    metrics: [],
    sections: [section(route, itemsFrom(payloads[0], aliases[route]))],
  };
}

export function staffViewHasData(view: StaffViewModel) {
  return view.metrics.length > 0 || view.sections.some((entry) => entry.items.length > 0);
}
