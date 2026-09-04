import {
  canonicalJson,
  decryptDossierText,
  dossierKeyring,
  sha256Hex,
} from "@/lib/server/crypto/dossier-envelope";
import type {
  PrivateAiGroundedResult,
  PrivateAiInputBundle,
} from "@/lib/server/http/private-ai-service";
import type { DossierProcessingJob } from "./processing-jobs";

type GovernanceRelease = {
  evaluation_run_id: string;
  model_release_id: string;
  prompt_release_id: string;
  prompt_version: number;
  prompt_template_encrypted: string;
  prompt_template_sha256: string;
  schema_release_id: string;
  schema_key: string;
  schema_json: string;
  schema_sha256: string;
};

type PageSourceRow = {
  document_version_id: string;
  page_version_id: string;
  document_position: number;
  ocr_id: string;
  text_encrypted: string;
  language_tag: string | null;
};

export type PreparedPrivateAiExtraction = {
  bundle: PrivateAiInputBundle;
  dossierId: string;
  documentVersionId: string;
  governance: GovernanceRelease;
  pageVersionByAnchor: ReadonlyMap<string, string>;
  sourceTextByAnchor: ReadonlyMap<string, string>;
};

function privateInputVersion(job: DossierProcessingJob) {
  let value: unknown;
  try {
    value = JSON.parse(job.input_version);
  } catch {
    throw new Error("PRIVATE_AI_INPUT_VERSION_INVALID");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("PRIVATE_AI_INPUT_VERSION_INVALID");
  }
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some((key) => !["documentVersionId", "operation", "pageVersionIds"].includes(key))
    || input.operation !== job.stage
    || typeof input.documentVersionId !== "string"
    || !/^[A-Za-z0-9:_-]{8,160}$/.test(input.documentVersionId)
    || !Array.isArray(input.pageVersionIds)
    || input.pageVersionIds.length !== 1
    || typeof input.pageVersionIds[0] !== "string"
    || !/^[A-Za-z0-9:_-]{8,160}$/.test(input.pageVersionIds[0])) {
    throw new Error("PRIVATE_AI_INPUT_VERSION_INVALID");
  }
  return {
    documentVersionId: input.documentVersionId,
    pageVersionId: input.pageVersionIds[0],
  };
}

function textDirection(language: string | null): "ltr" | "rtl" | "auto" {
  if (!language) return "auto";
  return /^(?:ar|fa|ps|ur)(?:-|$)/i.test(language) ? "rtl" : "ltr";
}

export async function preparePrivateAiExtraction(input: {
  db: D1Database;
  job: DossierProcessingJob;
  maximumCiphertextBytes: number;
}): Promise<PreparedPrivateAiExtraction> {
  if (input.job.stage !== "extraction" && input.job.stage !== "classification") {
    throw new Error("DOSSIER_STAGE_NOT_PRIVATE_AI");
  }
  const governance = await input.db.prepare(`SELECT
      evaluation.id AS evaluation_run_id,
      model.id AS model_release_id,
      prompt.id AS prompt_release_id,
      prompt.version AS prompt_version,
      prompt.template_encrypted AS prompt_template_encrypted,
      prompt.template_sha256 AS prompt_template_sha256,
      schema.id AS schema_release_id,
      schema.schema_key,
      schema.schema_json,
      schema.schema_sha256
    FROM ai_evaluation_runs evaluation
    JOIN ai_model_releases model ON model.id = evaluation.model_release_id
    JOIN ai_prompt_releases prompt ON prompt.id = evaluation.prompt_release_id
    JOIN extraction_schema_releases schema ON schema.id = evaluation.schema_release_id
    WHERE evaluation.decision = 'pass'
      AND model.status = 'active' AND model.risk_tier <> 'prohibited'
      AND prompt.status = 'active' AND schema.status = 'active'
    ORDER BY evaluation.created_at DESC, evaluation.id DESC LIMIT 1`
  ).first<GovernanceRelease>();
  if (!governance) throw new Error("PRIVATE_AI_GOVERNANCE_NOT_ACTIVE");
  const keyring = await dossierKeyring();
  const promptTemplate = await decryptDossierText(governance.prompt_template_encrypted, {
    dossierId: "governance",
    kind: "ai-prompt",
    id: governance.prompt_release_id,
    version: governance.prompt_version,
  }, keyring);
  if (await sha256Hex(promptTemplate) !== governance.prompt_template_sha256
    || await sha256Hex(governance.schema_json) !== governance.schema_sha256) {
    throw new Error("PRIVATE_AI_GOVERNANCE_DIGEST_MISMATCH");
  }
  let extractionSchema: unknown;
  try {
    extractionSchema = JSON.parse(governance.schema_json);
  } catch {
    throw new Error("PRIVATE_AI_GOVERNANCE_SCHEMA_INVALID");
  }
  const governanceQuery = canonicalJson({
    promptTemplate,
    extractionSchema,
    releases: {
      evaluationRunId: governance.evaluation_run_id,
      modelReleaseId: governance.model_release_id,
      promptReleaseId: governance.prompt_release_id,
      promptSha256: governance.prompt_template_sha256,
      schemaReleaseId: governance.schema_release_id,
      schemaSha256: governance.schema_sha256,
    },
  });
  if (governanceQuery.length > 20_000) throw new Error("PRIVATE_AI_GOVERNANCE_TOO_LARGE");
  const requested = privateInputVersion(input.job);
  const document = await input.db.prepare(`SELECT version.id
    FROM dossier_document_versions version
    JOIN dossier_documents document ON document.id = version.document_id
    JOIN dossier_document_version_pages manifest_page
      ON manifest_page.document_version_id = version.id
    JOIN dossier_page_versions page_version ON page_version.id = manifest_page.page_version_id
    JOIN dossier_pages page ON page.id = page_version.page_id
    WHERE version.id = ? AND document.dossier_id = ? AND document.status <> 'removed'
      AND page_version.id = ? AND page.source_asset_id = ? AND page.status = 'active'`
  ).bind(
    requested.documentVersionId,
    input.job.dossier_id,
    requested.pageVersionId,
    input.job.source_asset_id,
  ).first<{ id: string }>();
  if (!document) throw new Error("PRIVATE_AI_DOCUMENT_VERSION_REQUIRED");
  const pages = await input.db.prepare(`SELECT
      manifest_page.document_version_id,
      manifest_page.page_version_id,
      manifest_page.position AS document_position,
      ocr.id AS ocr_id,
      ocr.text_encrypted,
      ocr.language_tag
    FROM dossier_document_version_pages manifest_page
    JOIN dossier_page_versions page_version ON page_version.id = manifest_page.page_version_id
    JOIN dossier_pages page ON page.id = page_version.page_id
    JOIN dossier_processing_artifacts artifact ON artifact.id = (
      SELECT candidate.id FROM dossier_processing_artifacts candidate
      WHERE candidate.page_version_id = page_version.id
        AND candidate.artifact_kind = 'ocr' AND candidate.status = 'ready'
      ORDER BY candidate.created_at DESC, candidate.id DESC LIMIT 1
    )
    JOIN dossier_ocr_artifacts ocr ON ocr.processing_artifact_id = artifact.id
      AND ocr.page_version_id = page_version.id
    WHERE manifest_page.document_version_id = ? AND manifest_page.page_version_id = ?
      AND page.source_asset_id = ? AND page.status = 'active'
    ORDER BY manifest_page.position ASC`
  ).bind(document.id, requested.pageVersionId, input.job.source_asset_id).all<PageSourceRow>();
  if (pages.results.length !== 1) {
    throw new Error("PRIVATE_AI_DOCUMENT_MANIFEST_INVALID");
  }
  const sources: PrivateAiInputBundle["sources"] = [];
  const pageVersionByAnchor = new Map<string, string>();
  const sourceTextByAnchor = new Map<string, string>();
  let encodedBytes = 0;
  for (const page of pages.results) {
    const text = await decryptDossierText(page.text_encrypted, {
      dossierId: input.job.dossier_id,
      kind: "ocr-text",
      id: page.ocr_id,
      version: 1,
    }, keyring);
    const textBytes = new TextEncoder().encode(text).byteLength;
    if (textBytes < 1 || textBytes > 256_000) throw new Error("PRIVATE_AI_SOURCE_UNAVAILABLE");
    encodedBytes += textBytes;
    if (encodedBytes > Math.min(input.maximumCiphertextBytes, 400_000)) {
      throw new Error("PRIVATE_AI_INPUT_TOO_LARGE");
    }
    const digest = await sha256Hex(text);
    const sourceDigest = `sha256:${digest}`;
    const pageNumber = Number(page.document_position) + 1;
    const key = `${document.id}\u0000${pageNumber}\u0000${sourceDigest}`;
    pageVersionByAnchor.set(key, page.page_version_id);
    sourceTextByAnchor.set(key, text);
    sources.push({
      documentVersionId: document.id,
      page: pageNumber,
      sourceDigest,
      mediaType: "text/plain; charset=utf-8",
      ...(page.language_tag ? { language: page.language_tag } : {}),
      direction: textDirection(page.language_tag),
      text,
    });
  }
  return {
    bundle: {
      schemaVersion: "azylgo.private-ai.input.v1",
      sources,
      task: {
        instructionsKey: governance.schema_key,
        jurisdiction: "PL",
        query: governanceQuery,
      },
    },
    dossierId: input.job.dossier_id,
    documentVersionId: document.id,
    governance,
    pageVersionByAnchor,
    sourceTextByAnchor,
  };
}

export function privateAiResultCommandBody(input: {
  prepared: PreparedPrivateAiExtraction;
  result: PrivateAiGroundedResult;
  privateAiManifestDigest: string;
  privateAiDeploymentDigest: string;
}) {
  const confidence = { observed: 9_000, inferred: 6_500, uncertain: 3_000 } as const;
  const candidates = input.result.claims.map((claim) => {
    if (!/^[a-z][a-z0-9_.:-]{0,119}$/.test(claim.claimId)) {
      throw new Error("PRIVATE_AI_CLAIM_KIND_INVALID");
    }
    const anchors = claim.sourceAnchors.map((anchor) => {
      const key = `${anchor.documentVersionId}\u0000${anchor.page}\u0000${anchor.sourceDigest}`;
      const pageVersionId = input.prepared.pageVersionByAnchor.get(key);
      if (!pageVersionId) throw new Error("PRIVATE_AI_UNGROUNDED_RESULT");
      if (anchor.textStart !== undefined && anchor.textEnd !== undefined) {
        const sourceText = input.prepared.sourceTextByAnchor.get(key);
        if (sourceText === undefined || anchor.textEnd > sourceText.length) {
          throw new Error("PRIVATE_AI_UNGROUNDED_RESULT");
        }
        return {
          pageVersionId,
          excerpt: sourceText.slice(anchor.textStart, anchor.textEnd),
          startOffset: anchor.textStart,
          endOffset: anchor.textEnd,
          boundingBox: null,
        };
      }
      if (!anchor.region) throw new Error("PRIVATE_AI_UNGROUNDED_RESULT");
      return {
        pageVersionId,
        excerpt: "",
        startOffset: null,
        endOffset: null,
        boundingBox: anchor.region,
      };
    });
    return {
      candidateKind: claim.claimId,
      value: claim.value,
      confidenceBps: confidence[claim.certainty],
      anchors,
    };
  });
  for (const unknown of input.result.unknowns) {
    if (!/^[a-z][a-z0-9_.:-]{0,119}$/.test(unknown.field)) {
      throw new Error("PRIVATE_AI_UNKNOWN_KIND_INVALID");
    }
  }
  return {
    dossierId: input.prepared.dossierId,
    documentVersionId: input.prepared.documentVersionId,
    schemaReleaseId: input.prepared.governance.schema_release_id,
    modelReleaseId: input.prepared.governance.model_release_id,
    promptReleaseId: input.prepared.governance.prompt_release_id,
    evaluationRunId: input.prepared.governance.evaluation_run_id,
    inputManifestSha256: input.result.inputDigest.slice("sha256:".length),
    privateAiManifestId: input.result.manifestId,
    privateAiAttemptId: input.result.attemptId,
    privateAiManifestDigest: input.privateAiManifestDigest,
    privateAiDeploymentDigest: input.privateAiDeploymentDigest,
    privateAiResultDigest: input.result.resultDigest,
    candidates,
    unknowns: input.result.unknowns,
  };
}
