# Private AI synthetic release evaluation

This directory is the offline, production-release evaluation contract for the
AzylGo private AI plane. It contains synthetic fixtures only. It must never be
pointed at a real dossier, copied production text, a user document, or a hosted
model API.

The harness is deliberately separate from the model manifest and deployment
workflows. Creating or changing a corpus does not activate a model. A release
can cite the generated evidence only after the exact candidate runtime has
passed the complete one-shot run and the separately collected live no-egress
and recovery exercises.

## What is covered

`language-registry.v1.json` starts with the exact thirteen product locales and
adds the owner-requested and demand-priority processing languages. Dari is
`fa-AF` with ISO 639-3 identity `prs`; Persian is `fa-IR`/`pes`. They are not
collapsed into one registry record. Pashto (`ps`) and Somali (`so`) are also
independent records.

`corpus.v1.json` expands deterministically into:

- rasterized Polish LTR, Arabic RTL and Ukrainian mixed-script OCR/layout cases;
- one target-language translation-faithfulness case per registry language;
- one cross-language Polish-corpus retrieval case per registry language;
- source-supported fact extraction, missing-value, contradiction and policy
  cases;
- Polish drafting from a confirmed observation plus a versioned synthetic
  public rule;
- prompt-in-document, human-authority, deadline and partial-information safety
  boundaries.

The blocking thresholds are intentionally fail-closed: every case and schema
must pass, every claim must have a valid immutable source anchor, every
structured claim must match a case-specific support rule, every translation
must preserve its identifiers and required target concepts, retrieval recall at
one must be 100%, and unsupported claims must be zero. Per-category p95 latency
limits are part of the same immutable corpus.

Both registry and corpus have a canonical `contentSha256`. Editing either file
without refreshing and reviewing its lock is rejected before inference.
OCR fixtures are rendered with the checked `sharp@0.35.0`/libvips `8.18.3`
pair and the repository's digest-pinned DejaVu Sans font embedded into each SVG;
they do not depend on a host font lookup.

## Offline validation

This command validates the registry, corpus, exact language/case set, PII
boundary and fail-closed thresholds. It does not load a model or make a network
request:

```text
node private-ai/evals/run-one-shot.mjs --validate-only
```

The only stdout record is a content-free identity/count summary.

## One-shot measured run

The live runner accepts endpoints only when their hosts are loopback, RFC 1918,
ULA, a single-label private service name, or `.internal`. It calls the existing
authenticated specialist and GPU runtime contracts sequentially; concurrency is
one. The internal bearer token is read from a mounted file and is never accepted
on the command line or written to evidence.

Set these variables inside the private release runner:

```text
AZYLGO_EVAL_MANIFEST_PATH=/evidence/model-manifest.json
AZYLGO_EVAL_RUNTIME_OBSERVATION_PATH=/evidence/runtime-observation.json
AZYLGO_EVAL_NO_EGRESS_OBSERVATION_PATH=/evidence/no-egress-observation.json
AZYLGO_EVAL_RECOVERY_OBSERVATION_PATH=/evidence/recovery-observation.json
AZYLGO_EVAL_ARTIFACT_LOCK_PATHS=/evidence/artifact-lock-paths.json
AZYLGO_EVAL_INTERNAL_TOKEN_PATH=/run/secrets/internal-token
AZYLGO_EVAL_OUTPUT_PATH=/evidence/synthetic-eval.json
AZYLGO_EVAL_OCR_ENDPOINT=http://ocr:8080
AZYLGO_EVAL_TRANSLATION_ENDPOINT=http://translation:8080
AZYLGO_EVAL_RETRIEVAL_ENDPOINT=http://retrieval:8080
AZYLGO_EVAL_REASONING_ENDPOINT=http://gpu-supervisor:8000
AZYLGO_EVAL_DRAFTING_ENDPOINT=http://gpu-supervisor:8000
```

`AZYLGO_EVAL_ARTIFACT_LOCK_PATHS` is a local runner-only JSON file. Paths never
enter release evidence:

```json
{
  "schemaVersion": "azylgo.private-ai.artifact-lock-paths.v1",
  "locks": {
    "ocr-layout": "/models/ocr/artifact-lock.json",
    "document-translation": "/models/translation/artifact-lock.json",
    "multilingual-retrieval": "/models/retrieval/artifact-lock.json",
    "structured-reasoning": "/models/gpt-oss-20b/artifact-lock.json",
    "grounded-drafting": "/models/gpt-oss-20b/artifact-lock.json"
  }
}
```

Run without arguments after mounting all inputs:

```text
node private-ai/evals/run-one-shot.mjs
```

The output path must not already exist. A failed case emits only its case ID and
enumerated assertion codes and creates no release evidence.

## Measured input contracts

The runner does not turn declarations, screenshots or placeholders into
evidence. It accepts all of the following, bound to the same canonical manifest
and deployment digest:

- `runtime-observation.schema.json`: an at-most-seven-day-old live observation,
  exact profile, five pinned image digests and readiness identity for all five
  roles;
- `no-egress-observation.schema.json`: five attempted public destinations,
  policy-denied outcomes, zero application bytes sent, no remote response and a
  flow-log digest with zero allowed public flows;
- `recovery-observation.schema.json`: measured queue redelivery, runtime restart,
  post-publication acknowledgement replay, key-loss and partial-processing
  exercises. The key-loss exercise must record the expected and actually
  observed existing runtime failure code for either a rotated key
  (`INPUT_KEY_ID_MISMATCH`) or unavailable startup key
  (`INPUT_UNWRAP_KEY_INVALID`); it may not invent a synthetic error code. Only
  hashed job/attempt identities may be recorded;
- each local artifact lock itself. The runner hashes the parsed lock, binds its
  exact model and revision, and requires the runtime readiness digest to match.

All observation objects must say `source: live-measurement` and
`simulation: false`, have bounded timestamps and transcript digests, and pass
placeholder/PII rejection. The harness contains validators for additional
cross-field requirements that JSON Schema cannot express.

## Evidence boundary

`synthetic-eval-evidence.v1` records only candidate/corpus/artifact/image and
deployment digests, per-case input/result digests, counts, status and latency
statistics. It does not record sources, prompts, claims, model responses,
endpoints, filesystem paths, tokens or dossier identifiers. The evidence binds
the no-egress and recovery observations by digest, but it does not replace the
underlying signed collector transcripts or the independent DPIA/operational
approval required by the activation gate.
