"use client";

import type { FormEvent } from "react";
import type { AzylGoLocale } from "../../lib/azylgo-locale";
import { cabinetMessages } from "../../shared/i18n/cabinet";
import { staffAdminActionMessages } from "../i18n/admin-actions";
import { governanceActionMessages } from "../i18n/governance-actions";
import { staffMessages } from "../i18n/staff";
import styles from "./GovernanceReleaseOperations.module.css";

type UnknownRecord = Record<string, unknown>;
type SubmitGovernanceMutation = (
  endpoint: string,
  body: Record<string, unknown> & { action: string },
  revision: number,
) => void;

function object(value: unknown): UnknownRecord | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as UnknownRecord : null;
}

function list(value: unknown, key: string) {
  const source = object(value)?.[key];
  return Array.isArray(source)
    ? source.map(object).filter((entry): entry is UnknownRecord => entry !== null).slice(0, 250)
    : [];
}

function text(value: unknown) {
  return typeof value === "string" ? value : "";
}

function revision(value: unknown) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 1 ? number : null;
}

function releaseOption(row: UnknownRecord, key: string) {
  return [text(row[key]), text(row.id), revision(row.revision)].filter(Boolean).join(" · ");
}

function parseObjectField(form: HTMLFormElement, name: string, errorMessage: string) {
  const field = form.elements.namedItem(name);
  if (!(field instanceof HTMLTextAreaElement)) return null;
  try {
    const value = JSON.parse(field.value) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("OBJECT_REQUIRED");
    field.setCustomValidity("");
    return value as Record<string, unknown>;
  } catch {
    field.setCustomValidity(errorMessage);
    field.reportValidity();
    return null;
  }
}

export default function GovernanceReleaseOperations({
  locale,
  governance,
  busy,
  onSubmit,
}: {
  locale: AzylGoLocale;
  governance: unknown;
  busy: boolean;
  onSubmit: SubmitGovernanceMutation;
}) {
  const copy = governanceActionMessages(locale);
  const staffCopy = staffMessages(locale);
  const adminCopy = staffAdminActionMessages(locale);
  const common = cabinetMessages(locale).common;
  const models = list(governance, "modelReleases");
  const prompts = list(governance, "promptReleases");
  const schemas = list(governance, "schemaReleases");

  return (
    <section className={styles.panel} aria-labelledby="governance-create-title">
      <div>
        <h2 id="governance-create-title">{copy.title}</h2>
        <p className={styles.intro}>{copy.intro}</p>
      </div>
      <div className={styles.grid}>
        <form className={styles.form} onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          onSubmit("/api/v2/internal/governance/models", {
            action: "create",
            providerKey: data.get("providerKey"),
            modelKey: data.get("modelKey"),
            releaseKey: data.get("releaseKey"),
            riskTier: data.get("riskTier"),
          }, 1);
        }}>
          <h3>{staffCopy.sections.modelReleases}</h3>
          <label>{copy.providerKey}<input name="providerKey" maxLength={120} required disabled={busy} /></label>
          <label>{copy.modelKey}<input name="modelKey" maxLength={120} required disabled={busy} /></label>
          <label>{copy.releaseKey}<input name="releaseKey" maxLength={120} required disabled={busy} /></label>
          <label>{copy.riskTier}<select name="riskTier" defaultValue="high" disabled={busy}>
            <option value="low">{copy.riskLow}</option>
            <option value="medium">{copy.riskMedium}</option>
            <option value="high">{copy.riskHigh}</option>
            <option value="prohibited">{copy.riskProhibited}</option>
          </select></label>
          <button type="submit" disabled={busy}>{copy.createRelease}</button>
        </form>

        <form className={styles.form} onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          onSubmit("/api/v2/internal/governance/prompts", {
            action: "create",
            promptKey: data.get("promptKey"),
            version: Number(data.get("version")),
            template: data.get("template"),
          }, 1);
        }}>
          <h3>{staffCopy.sections.promptReleases}</h3>
          <label>{copy.promptKey}<input name="promptKey" maxLength={120} required disabled={busy} /></label>
          <label>{copy.version}<input name="version" type="number" min={1} max={1_000_000} defaultValue={1} required disabled={busy} /></label>
          <label>{copy.template}<textarea name="template" rows={7} maxLength={128_000} required disabled={busy} /></label>
          <button type="submit" disabled={busy}>{copy.createRelease}</button>
        </form>

        <form className={styles.form} onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          const schema = parseObjectField(event.currentTarget, "schema", common.errorBody);
          if (!schema) return;
          const data = new FormData(event.currentTarget);
          onSubmit("/api/v2/internal/governance/schemas", {
            action: "create",
            schemaKey: data.get("schemaKey"),
            version: Number(data.get("version")),
            schema,
          }, 1);
        }}>
          <h3>{staffCopy.sections.schemaReleases}</h3>
          <label>{copy.schemaKey}<input name="schemaKey" maxLength={120} required disabled={busy} /></label>
          <label>{copy.version}<input name="version" type="number" min={1} max={1_000_000} defaultValue={1} required disabled={busy} /></label>
          <label>{copy.schemaJson}<textarea name="schema" rows={7} maxLength={128_000} required disabled={busy} /></label>
          <button type="submit" disabled={busy}>{copy.createRelease}</button>
        </form>

        <form className={styles.form} onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          const metrics = parseObjectField(event.currentTarget, "metrics", common.errorBody);
          if (!metrics) return;
          const data = new FormData(event.currentTarget);
          const model = models.find((row) => row.id === data.get("modelReleaseId"));
          const prompt = prompts.find((row) => row.id === data.get("promptReleaseId"));
          const schema = schemas.find((row) => row.id === data.get("schemaReleaseId"));
          const modelRevision = revision(model?.revision);
          const promptRevision = revision(prompt?.revision);
          const schemaRevision = revision(schema?.revision);
          const modelSha256 = text(model?.release_sha256);
          const promptSha256 = text(prompt?.template_sha256);
          const schemaSha256 = text(schema?.schema_sha256);
          if (!model || !prompt || !schema || !modelRevision || !promptRevision || !schemaRevision
            || !modelSha256 || !promptSha256 || !schemaSha256) return;
          onSubmit("/api/v2/internal/governance/evaluations", {
            action: "record",
            evaluationKind: data.get("evaluationKind"),
            datasetVersion: data.get("datasetVersion"),
            decision: data.get("decision"),
            modelReleaseId: model.id,
            promptReleaseId: prompt.id,
            schemaReleaseId: schema.id,
            promptRevision,
            schemaRevision,
            modelSha256,
            promptSha256,
            schemaSha256,
            metrics,
          }, modelRevision);
        }}>
          <h3>{copy.recordEvaluation}</h3>
          <label>{copy.evaluationKind}<input name="evaluationKind" maxLength={120} required disabled={busy} /></label>
          <label>{copy.datasetVersion}<input name="datasetVersion" maxLength={120} required disabled={busy} /></label>
          <label>{copy.modelRelease}<select name="modelReleaseId" required disabled={busy}><option value="">{common.unknown}</option>{models.map((row) => <option value={text(row.id)} key={text(row.id)}>{releaseOption(row, "model_key")}</option>)}</select></label>
          <label>{copy.promptRelease}<select name="promptReleaseId" required disabled={busy}><option value="">{common.unknown}</option>{prompts.map((row) => <option value={text(row.id)} key={text(row.id)}>{releaseOption(row, "prompt_key")}</option>)}</select></label>
          <label>{copy.schemaRelease}<select name="schemaReleaseId" required disabled={busy}><option value="">{common.unknown}</option>{schemas.map((row) => <option value={text(row.id)} key={text(row.id)}>{releaseOption(row, "schema_key")}</option>)}</select></label>
          <label>{copy.decision}<select name="decision" defaultValue="needs_review" disabled={busy}>
            <option value="pass">{adminCopy.approve}</option>
            <option value="fail">{adminCopy.reject}</option>
            <option value="needs_review">{adminCopy.pendingActions}</option>
          </select></label>
          <label>{copy.metricsJson}<textarea name="metrics" rows={7} maxLength={128_000} required disabled={busy} /></label>
          <button type="submit" disabled={busy || models.length === 0 || prompts.length === 0 || schemas.length === 0}>{copy.recordEvaluation}</button>
        </form>
      </div>
    </section>
  );
}
