import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";
import {
  IN_TOTO_PAYLOAD_TYPE,
  IN_TOTO_STATEMENT_TYPE,
  SBOM_FORMAT,
  SBOM_MEDIA_TYPE,
  SBOM_REFERENCE_PREDICATE_TYPE,
  SBOM_REFERENCE_SCHEMA_VERSION,
  SIGSTORE_BUNDLE_MEDIA_TYPE,
  canonicalJson,
  createSbomReferencePredicate,
  validateCosignSbomVerificationOutput,
  validateSbomAttestationBundle,
  validateSbomReferencePredicate,
  validateSbomReferenceStatement,
} from "../private-ai/release/cloud-run-images/phase-evidence-contract.mjs";

const repository = resolve(import.meta.dirname, "..");
const releaseDirectory = join(repository, "private-ai", "release", "cloud-run-images");
const hex = (character) => character.repeat(64);

function referenceValues() {
  const manifestDigest = `sha256:${hex("a")}`;
  return {
    imageName: "gpu_supervisor",
    reference: `europe-west4-docker.pkg.dev/azylgo-private-ai-20260831/private-ai/gpu-supervisor@${manifestDigest}`,
    manifestDigest,
    repository: "azylgo/azylgo",
    ref: "refs/heads/main",
    sourceSha: "b".repeat(40),
    specSha256: hex("c"),
    sbomRelativePath: "gpu_supervisor/sbom.spdx.json",
    sbomSha256: hex("d"),
    sbomBytes: 4_294_967_296,
  };
}

function statement(values = referenceValues()) {
  return {
    _type: IN_TOTO_STATEMENT_TYPE,
    subject: [{
      name: values.reference.slice(0, values.reference.lastIndexOf("@")),
      digest: { sha256: values.manifestDigest.slice("sha256:".length) },
    }],
    predicateType: SBOM_REFERENCE_PREDICATE_TYPE,
    predicate: createSbomReferencePredicate(values),
  };
}

function envelope(statementValue = statement()) {
  return {
    payloadType: IN_TOTO_PAYLOAD_TYPE,
    payload: Buffer.from(canonicalJson(statementValue)).toString("base64"),
    signatures: [{ keyid: "", sig: "c2lnbmF0dXJl" }],
  };
}

function bundle(statementValue = statement(), overrides = {}) {
  return {
    mediaType: SIGSTORE_BUNDLE_MEDIA_TYPE,
    dsseEnvelope: envelope(statementValue),
    verificationMaterial: {
      tlogEntries: [{
        logIndex: "2689955698",
        integratedTime: "1788378779",
        logId: { keyId: "cmVrb3ItdjIta2V5" },
        kindVersion: { kind: "dsse", version: "0.0.1" },
        canonicalizedBody: "cHJvZHVjdGlvbi1zaGFwZWQtZHNzZS1ib2R5",
        inclusionPromise: { signedEntryTimestamp: "c2lnbmVkLWVudHJ5LXRpbWVzdGFtcA==" },
        inclusionProof: { logIndex: "2568051436", rootHash: "cmVrb3Itcm9vdC1oYXNo", treeSize: "2568051452", hashes: [] },
        ...overrides,
      }],
    },
  };
}

test("compact SBOM reference is deterministic and does not embed the SPDX document", () => {
  const values = referenceValues();
  const first = createSbomReferencePredicate(values);
  const second = createSbomReferencePredicate(structuredClone(values));
  assert.equal(canonicalJson(first), canonicalJson(second));
  assert.deepEqual(first, {
    schemaVersion: SBOM_REFERENCE_SCHEMA_VERSION,
    subject: {
      imageName: values.imageName,
      reference: values.reference,
      manifestDigest: values.manifestDigest,
    },
    source: {
      repository: values.repository,
      ref: values.ref,
      sourceSha: values.sourceSha,
      specSha256: values.specSha256,
    },
    sbom: {
      format: SBOM_FORMAT,
      mediaType: SBOM_MEDIA_TYPE,
      relativePath: values.sbomRelativePath,
      sha256: values.sbomSha256,
      bytes: values.sbomBytes,
    },
  });
  assert.ok(Buffer.byteLength(canonicalJson(first)) < 1_024);
  assert.doesNotMatch(canonicalJson(first), /packages|relationships|documentDescribes|timestamp/i);
  assert.equal(validateSbomReferencePredicate({ predicate: first, ...values }), first);
});

test("exact statement accepts the production Cosign DSSE entry and the hashedrekord zero-time alternate", () => {
  const values = referenceValues();
  const exactStatement = statement(values);
  const exactBundle = bundle(exactStatement);
  assert.equal(validateSbomReferenceStatement({ statement: exactStatement, ...values }), exactStatement);
  assert.equal(validateSbomAttestationBundle({ bundle: exactBundle, ...values }), exactBundle);
  const hashedrekord = bundle(exactStatement, {
    logIndex: "0",
    integratedTime: "0",
    kindVersion: { kind: "hashedrekord", version: "0.0.2" },
    inclusionProof: undefined,
  });
  assert.equal(validateSbomAttestationBundle({ bundle: hashedrekord, ...values }), hashedrekord);
});

test("Cosign JSONL verification output must contain the exact attestation", () => {
  const values = referenceValues();
  const staleStatement = statement(values);
  staleStatement.predicate.sbom.sha256 = hex("e");
  const staleEnvelope = envelope(staleStatement);
  const exactEnvelope = envelope(statement(values));
  const output = `${JSON.stringify(staleEnvelope)}\n${JSON.stringify(exactEnvelope)}\n`;
  assert.deepEqual(validateCosignSbomVerificationOutput({ output, ...values }), exactEnvelope);
  assert.throws(
    () => validateCosignSbomVerificationOutput({ output: JSON.stringify(staleEnvelope), ...values }),
    /SBOM_EXACT_ATTESTATION_NOT_VERIFIED/,
  );
  assert.deepEqual(
    validateCosignSbomVerificationOutput({ output: JSON.stringify([staleEnvelope, exactEnvelope]), ...values }),
    exactEnvelope,
  );
});

test("DSSE validation rejects every security-relevant binding mutation", () => {
  const values = referenceValues();
  const mutations = [
    (value) => { value.subject[0].name = "wrong.example/image"; },
    (value) => { value.subject[0].digest.sha256 = hex("f"); },
    (value) => { value.predicateType = "https://example.invalid/predicate"; },
    (value) => { value.predicate.subject.reference = value.predicate.subject.reference.replace("gpu-supervisor", "other"); },
    (value) => { value.predicate.source.repository = "other/repository"; },
    (value) => { value.predicate.source.ref = "refs/heads/other"; },
    (value) => { value.predicate.source.sourceSha = "0".repeat(40); },
    (value) => { value.predicate.source.specSha256 = hex("0"); },
    (value) => { value.predicate.sbom.sha256 = hex("0"); },
    (value) => { value.predicate.sbom.bytes += 1; },
    (value) => { value.predicate.sbom.format = "cyclonedx-json"; },
    (value) => { value.predicate.sbom.relativePath = "other/sbom.spdx.json"; },
    (value) => { value.predicate.unexpected = true; },
  ];
  for (const mutate of mutations) {
    const changed = structuredClone(statement(values));
    mutate(changed);
    assert.throws(() => validateSbomReferenceStatement({ statement: changed, ...values }));
  }
});

test("bundle validation fails closed on missing or malformed Rekor evidence", () => {
  const values = referenceValues();
  const noEntries = bundle(statement(values));
  noEntries.verificationMaterial.tlogEntries = [];
  assert.throws(() => validateSbomAttestationBundle({ bundle: noEntries, ...values }), /SBOM_ATTESTATION_TLOG_MISSING/);

  for (const invalid of [
    { integratedTime: "-1" },
    { logIndex: "-1" },
    { kindVersion: { kind: "dsse", version: "0.0.2" } },
    { kindVersion: { kind: "hashedrekord", version: "0.0.1" } },
    { canonicalizedBody: "" },
    { inclusionPromise: undefined, inclusionProof: undefined },
  ]) {
    assert.throws(
      () => validateSbomAttestationBundle({ bundle: bundle(statement(values), invalid), ...values }),
      /SBOM_ATTESTATION_TLOG_INVALID/,
    );
  }

  const wrongPayload = statement(values);
  wrongPayload.predicate.sbom.sha256 = hex("0");
  assert.throws(
    () => validateSbomAttestationBundle({ bundle: bundle(wrongPayload), ...values }),
    /SBOM_ATTESTATION_BUNDLE_INVALID/,
  );
});

test("publisher never sends full SPDX to Cosign and never disables transparency verification", async () => {
  const [publisher, contract, spec] = await Promise.all([
    readFile(join(releaseDirectory, "publish-immutable-images.mjs"), "utf8"),
    readFile(join(releaseDirectory, "phase-evidence-contract.mjs"), "utf8"),
    readFile(join(releaseDirectory, "image-release-spec.json"), "utf8").then(JSON.parse),
  ]);
  assert.match(publisher, /"--predicate", sbomReferencePath/);
  assert.match(publisher, /"--bundle", sbomAttestationBundle/);
  assert.match(publisher, /"--new-bundle-format=true"/);
  assert.match(publisher, /"--check-claims=true"/);
  assert.match(publisher, /SBOM_REFERENCE_PREDICATE_TYPE/);
  assert.doesNotMatch(publisher, /"--predicate", sbomPath/);
  assert.doesNotMatch(publisher, /"--type", "spdxjson"/);
  assert.doesNotMatch(publisher, /tlog-upload|insecure-ignore-tlog/);
  assert.match(contract, /SUPPORTED_REKOR_KIND_VERSIONS/);
  assert.match(contract, /"dsse\/0\.0\.1", "hashedrekord\/0\.0\.2"/);
  assert.equal(spec.schemaVersion, "azylgo.private-ai.cloud-run-image-release-spec.v3");
  assert.equal(spec.twoPhaseRelease.phaseA.evidenceSchemaVersion, "azylgo.private-ai.cloud-run-phase-a-evidence.v2");
  assert.equal(spec.evidenceExpectations.sbom.predicateType, SBOM_REFERENCE_PREDICATE_TYPE);
  assert.equal(spec.evidenceExpectations.sbom.transparencyLog, "required");
});
