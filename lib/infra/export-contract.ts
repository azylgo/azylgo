export const DOSSIER_EXPORT_MESSAGE_VERSION = 1 as const;
export const DOSSIER_EXPORT_MANIFEST_VERSION = "azylgo.dossier-export-manifest.v1" as const;

const EXPORT_ID = /^export_[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256 = /^[0-9a-f]{64}$/;
const SAFE_PATH = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[\p{L}\p{N}_.()\- /]{1,240}$/u;

export type DossierExportKind =
  | "case_bundle"
  | "document_pdf"
  | "draft_pdf"
  | "data_portability";

export type DossierExportMessage = {
  schemaVersion: typeof DOSSIER_EXPORT_MESSAGE_VERSION;
  exportId: string;
};

export type DossierExportManifestFile = {
  path: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  sourceKind: "generated" | "source_asset" | "document_version" | "draft_version";
  sourceId: string;
  sourceRevision: number;
};

export type DossierExportManifest = {
  schemaVersion: typeof DOSSIER_EXPORT_MANIFEST_VERSION;
  exportId: string;
  dossierId: string;
  exportKind: DossierExportKind;
  sourceRevision: number;
  createdAt: string;
  files: DossierExportManifestFile[];
};

export function parseDossierExportMessage(value: unknown): DossierExportMessage {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("INVALID_EXPORT_MESSAGE");
  }
  const record = value as Record<string, unknown>;
  if (
    record.schemaVersion !== DOSSIER_EXPORT_MESSAGE_VERSION
    || typeof record.exportId !== "string"
    || !EXPORT_ID.test(record.exportId)
    || Object.keys(record).some((key) => key !== "schemaVersion" && key !== "exportId")
  ) {
    throw new TypeError("INVALID_EXPORT_MESSAGE");
  }
  return { schemaVersion: DOSSIER_EXPORT_MESSAGE_VERSION, exportId: record.exportId };
}

export function assertExportKind(value: unknown): asserts value is DossierExportKind {
  if (!new Set(["case_bundle", "document_pdf", "draft_pdf", "data_portability"]).has(String(value))) {
    throw new TypeError("INVALID_EXPORT_KIND");
  }
}

function isoTimestamp(value: string) {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)
    && Number.isFinite(Date.parse(value));
}

export function createDossierExportManifest(input: Omit<DossierExportManifest, "schemaVersion" | "files"> & {
  files: readonly DossierExportManifestFile[];
}): DossierExportManifest {
  if (!EXPORT_ID.test(input.exportId) || !/^[A-Za-z0-9:_-]{8,180}$/.test(input.dossierId)) {
    throw new TypeError("INVALID_EXPORT_IDENTITY");
  }
  assertExportKind(input.exportKind);
  if (!Number.isInteger(input.sourceRevision) || input.sourceRevision < 1 || !isoTimestamp(input.createdAt)) {
    throw new TypeError("INVALID_EXPORT_VERSION");
  }
  const files = [...input.files].map((file) => {
    if (
      !SAFE_PATH.test(file.path)
      || file.path.includes("\\")
      || !/^[a-z0-9][a-z0-9.+-]{0,126}\/[a-z0-9][a-z0-9.+-]{0,126}$/i.test(file.contentType)
      || !Number.isInteger(file.sizeBytes)
      || file.sizeBytes < 1
      || file.sizeBytes > 536_870_912
      || !SHA256.test(file.sha256)
      || !new Set(["generated", "source_asset", "document_version", "draft_version"]).has(file.sourceKind)
      || !/^[A-Za-z0-9:_-]{3,180}$/.test(file.sourceId)
      || !Number.isInteger(file.sourceRevision)
      || file.sourceRevision < 1
    ) {
      throw new TypeError("INVALID_EXPORT_FILE");
    }
    return { ...file };
  }).sort((left, right) => left.path.localeCompare(right.path, "en"));
  if (!files.length || files.length > 1_000 || new Set(files.map((file) => file.path)).size !== files.length) {
    throw new TypeError("INVALID_EXPORT_FILE_SET");
  }
  return {
    schemaVersion: DOSSIER_EXPORT_MANIFEST_VERSION,
    exportId: input.exportId,
    dossierId: input.dossierId,
    exportKind: input.exportKind,
    sourceRevision: input.sourceRevision,
    createdAt: input.createdAt,
    files,
  };
}

