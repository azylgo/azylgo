# AzylGo Private AI Plane

**Status:** approved target architecture; production activation is disabled until the
model artifacts, private compute and release evidence named below exist.

## Decision

AzylGo uses a self-hosted AI plane for every operation that can see dossier content.
The reasoning and grounded-drafting model is the open-weight OpenAI
`gpt-oss-20b`, not the hosted ChatGPT, Codex or OpenAI API service. One local
artifact serves both logical roles on the initial one-L4 profile. It is surrounded
by smaller specialist models instead of being asked to do OCR, translation,
retrieval and safety enforcement by itself.

Real documents, extracted text, prompts, model responses and embeddings must never be
sent to OpenAI, Anthropic, Google, Cloudflare Workers AI or another hosted model API.
External models may help develop AzylGo only with synthetic or public material under
the repository worker policy.

## Physical boundary

The private AI plane is a separate EU-hosted network with no public inbound route and
default-deny outbound traffic. The Cloudflare application is the control plane. It may
enqueue an opaque job identifier, but it does not send dossier plaintext to a hosted
AI service.

The private plane pulls the encrypted input for that exact job over an authenticated
private transport, decrypts it only inside the processing boundary, and returns a
grounded result envelope. Plaintext scratch space is memory-backed and short-lived.
Logs and metrics contain identifiers, durations, result codes and aggregate resource
measurements, never dossier content.

Scale-from-zero is capability-first and remains inside that private transport. The
Worker sends a signed `GET /v1/capabilities` through its exact VPC Service binding;
that request starts the private runtime. It retries only connection failures and
`503` within a short fixed budget, then returns retryable unavailability to the
existing queue flow. It never calls a public wake endpoint or a hosted fallback, and
it does not read or transmit dossier bytes until the capability response is ready.

Every logical processing job has a separate opaque runtime `attemptId`. The active
attempt and its monotonically increasing attempt number are durable D1 state. Queue
redelivery and pending polls reuse that exact attempt and its per-attempt idempotency
key; they do not spend the local retry budget or restage input after the runtime has
accepted the job. A fresh attempt is permitted only after the runtime reports a
retryable terminal error (`RUNTIME_RESTARTED`, a job deadline, or a model endpoint
deadline/unavailability). Results, their digest, the extraction publication and the
idempotent acknowledgement all carry the same attempt identity. This ordering makes
the crash windows recoverable: publication precedes acknowledgement, and a published
result retains enough identity to repeat the acknowledgement after a Worker restart.

Production services are separated by responsibility:

- a small admission gateway performs mutual authentication, replay protection,
  idempotency and backpressure;
- an orchestrator executes versioned workflows and records the exact model manifest;
- isolated inference runtimes host the pinned model artifacts;
- deterministic validators enforce schemas, language boundaries, immutable source
  anchors and safety invariants;
- a private relational and vector store keeps dossier retrieval separate from the
  public legal-knowledge corpus;
- an append-only audit store records job and release evidence without prompt content;
- a dedicated key service holds decryption keys outside the application database.

## Fixed model roles

The initial candidate has five active model artifacts. A release may not silently
substitute another model or quantization.

| Role | Candidate | Purpose |
| --- | --- | --- |
| OCR and layout | PaddleOCR-VL 1.6 | page structure, reading order, tables and multilingual recognition |
| Translation | MADLAD-400 3B MT | faithful document translation without generative additions |
| Retrieval | BGE-M3 | multilingual dense, sparse and multi-vector retrieval |
| Structured reasoning | gpt-oss-20b | schema-constrained facts, contradiction labels and policy classification |
| Grounded drafting | gpt-oss-20b | Polish legal drafting with source attribution; the same pinned local artifact serves both GPU roles |

PP-OCRv5, `bge-reranker-v2-m3` and multilingual E5 are dormant
challengers. They are not production fallbacks until the same release gate approves
their exact artifacts and operating profile.

## Grounding and human authority

Every machine-derived value is a proposal. A fact is not confirmable without the
immutable source object version, page, character or region span and input digest that
support it. A draft may use only confirmed observations and versioned public legal
sources. An unsupported statement is omitted or rendered as unknown; the model may
not fill gaps from general knowledge.

The AI plane cannot:

- confirm a legal deadline;
- submit, sign or send a filing;
- change testimony or overwrite a source document;
- grant access to a dossier;
- delete dossier material;
- promote its own model, prompt or policy version.

Those actions remain explicit application workflows with qualified human authority,
optimistic concurrency and audit evidence. The safety gate returns enum labels and
source offsets only; its decoder is not allowed to emit replacement testimony.

## Language boundary

Product locale, preferred communication language, source-document language and target
translation language are distinct fields. Nationality is never used as a language
proxy. Language detection is a suggestion that the user or reviewer can correct.

The AI plane must preserve original text and script next to every translation. Mixed
language pages and right-to-left spans retain region-level language and direction
metadata. A model is not eligible merely because its card claims broad multilingual
support: AzylGo's synthetic release corpus must independently exercise Polish,
Ukrainian, Russian, Belarusian, Arabic, Dari, Persian, Pashto and Somali, then expand
from observed demand through the language registry.

## Training policy

The current product is **inference-only**. It does not fine-tune models, build a
training corpus, perform online learning or learn from user corrections. Dossier
content and human review decisions are not training data.

Future fine-tuning remains an explicit selection requirement: every production model
must have a commercially usable license and a technically supported adaptation path.
Enabling training later requires a separate product decision, DPIA, purpose and
retention policy, consent or another validated legal basis, dataset governance,
de-identification evidence, human approval and a new release gate. It must never be
enabled by a runtime flag alone.

## Activation gate

The checked-in manifest is deliberately `candidate-disabled`. Production activation
is blocked until all of the following are attached to one immutable manifest version:

1. exact upstream revision and artifact digest for every active model;
2. commercial-license review and software/model bills of materials;
3. signed container/runtime digests and a no-egress network test;
4. synthetic multilingual quality, attribution, safety and latency results;
5. restore, key-loss, queue-replay and partial-processing exercises;
6. DPIA and operational approval for real special-category personal data;
7. a release authorization for the integrated candidate, normally an independent
   protected-environment review. If required reviewer protection is unavailable,
   only an explicit, time-bounded repository-owner break-glass authorization bound
   to the exact candidate, review commit, evidence set, workflow run and first run
   attempt may replace that one condition.

The break-glass path is an exceptional release authorization, not a standing waiver.
It does not relax any technical, privacy or operational gate above, expires at its
recorded deadline, and must record that independent review was not completed. It must
never be presented as an independent review or a legal opinion.

Promotion creates a new manifest version. Challengers replace an active model only if
they improve the role metric by at least three absolute percentage points, stay within
twenty percent of its p95 latency and introduce no attribution or safety regression.
Changing the embedding model also requires an explicit reindex operation.

Until that evidence exists, the production capability endpoint must report the private
AI plane as unavailable and must reject dossier content rather than falling back to a
hosted provider.

## Application bridge

The production AzylGo Worker invokes `azylgo-private-ai-eu` only through the exact
`PRIVATE_AI_SERVICE` Service Binding. A Cloudflare Workflow named
`azylgo-private-ai-document-analysis` owns long-running document analysis. Its durable
input contains only the surface kind, opaque document ID and opaque attempt token;
document bytes, filenames and extracted text never enter Workflow arguments.

For supported JPG, PNG and WEBP images no larger than 4 MiB, the Workflow validates the exact capability
and RSA encryption JWK, encrypts canonical input with AES-256-GCM, wraps that key with
RSA-OAEP-256, stages the ciphertext, submits an idempotent job, polls only content-free
status and persists the grounded result before acknowledgement. OCR text is written to
an attempt-specific private R2 key. D1 publication advances through exact provider-token
CAS phases (`pending`, `ocr`, `publishing`), so an older Workflow cannot overwrite a
newer request. Runtime results are acknowledged only after the corresponding R2 or D1
write is durable.

Each acknowledgement step retries idempotently on a fixed 30-second cadence within
the runtime's 15-minute result-retention window. A separate `*/5 * * * *` scheduled
fallback retries any durable, unacknowledged receipt older than one minute; it does
not rerun inference or reread facts. The existing `17 * * * *` maintenance trigger
continues to own release-smoke and general retention reconciliation.

PDF analysis is deliberately unsupported in this first bridge. The API returns a
deterministic `PRIVATE_AI_PDF_UNSUPPORTED` error without a server error, keeps the
original file stored and moves analysis to a visible unavailable/manual-review state.
There is no Workers AI, public HTTPS model call or external fallback.
