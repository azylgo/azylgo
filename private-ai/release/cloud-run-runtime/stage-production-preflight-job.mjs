(() => {
  void (async () => {
    const { createHash } = await import("node:crypto");
    const { readFile } = await import("node:fs/promises");
    const { canonicalJson } = await import("file:///opt/azylgo/private-ai/src/canonical.mjs");
    const { verifyActivation } = await import("file:///opt/azylgo/private-ai/src/activation-preflight.mjs");
    const { probeNvidiaGpus } = await import("file:///opt/azylgo/private-ai/src/gpu-probe.mjs");

    const sha256 = (value) => createHash("sha256").update(value).digest("hex");
    const required = (name) => {
      const value = process.env[name];
      if (typeof value !== "string" || value.length < 1 || /[\r\n]/u.test(value)) throw new Error(`CONFIG_REQUIRED:${name}`);
      return value;
    };
    const imageSourceSha = required("AZYLGO_PREFLIGHT_IMAGE_SOURCE_SHA");
    const producerSha = required("AZYLGO_PREFLIGHT_PRODUCER_SHA");
    const promotionSha = required("AZYLGO_PREFLIGHT_PROMOTION_SHA");
    const manifestPath = required("AZYLGO_PREFLIGHT_MANIFEST_PATH");
    const manifestDigest = required("AZYLGO_PREFLIGHT_MANIFEST_DIGEST");
    const outputBucket = required("AZYLGO_PREFLIGHT_OUTPUT_BUCKET");
    const outputObject = required("AZYLGO_PREFLIGHT_OUTPUT_OBJECT");
    const scriptSha256 = required("AZYLGO_PREFLIGHT_SCRIPT_SHA256");
    const scriptBytes = Buffer.from(required("AZYLGO_PREFLIGHT_SCRIPT_B64"), "base64url");
    const gitSha = /^[a-f0-9]{40}$/u;
    const digest = /^[a-f0-9]{64}$/u;
    if (![imageSourceSha, producerSha, promotionSha].every((value) => gitSha.test(value))
      || new Set([imageSourceSha, producerSha, promotionSha]).size !== 3
      || !digest.test(manifestDigest) || !digest.test(scriptSha256) || sha256(scriptBytes) !== scriptSha256
      || outputBucket !== "azylgo-private-ai-20260831-release-evidence-eu") {
      throw new Error("PREFLIGHT_BINDING_INVALID");
    }
    const expectedPrefix = `private-ai-release/phase-b/${imageSourceSha}/`;
    const expectedSuffix = `/stage-production-preflight/${producerSha}/${promotionSha}`
      + `/${required("AZYLGO_PREFLIGHT_RUN_ID")}/${required("AZYLGO_PREFLIGHT_RUN_ATTEMPT")}/${manifestDigest}/execution.json`;
    if (!outputObject.startsWith(expectedPrefix) || !outputObject.endsWith(expectedSuffix)
      || manifestPath !== `/release-inputs/${outputObject.replace(/\/execution\.json$/u, "/model-manifest.production.json")}`) {
      throw new Error("PREFLIGHT_OBJECT_SCOPE_INVALID");
    }
    const jobName = required("CLOUD_RUN_JOB");
    const executionName = required("CLOUD_RUN_EXECUTION");
    if (jobName !== "azylgo-private-ai-production-gpu-proof" || process.env.CLOUD_RUN_TASK_INDEX !== "0"
      || !executionName.startsWith(`${jobName}-`)) throw new Error("PREFLIGHT_EXECUTION_IDENTITY_INVALID");

    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    if (sha256(canonicalJson(manifest)) !== manifestDigest) throw new Error("PREFLIGHT_MANIFEST_DIGEST_MISMATCH");
    const gpuInventory = await probeNvidiaGpus();
    const result = await verifyActivation({ manifest, environment: process.env, verifyArtifacts: true, gpuInventory });
    if (result.manifestDigest !== manifestDigest) throw new Error("PREFLIGHT_RESULT_MANIFEST_MISMATCH");
    const envelope = {
      schemaVersion: "azylgo.private-ai.production-preflight-execution.v1",
      status: "verified",
      imageSourceSha,
      producerSha,
      promotionSha,
      attestation: { ...result, status: "ok" },
      gpuInventory,
      execution: {
        jobName,
        executionName,
        taskIndex: 0,
        taskCount: 1,
        parallelism: 1,
        maxRetries: 0,
        scriptSha256,
      },
      contentFree: true,
    };
    const bytes = Buffer.from(`${canonicalJson(envelope)}\n`);
    const boundedJson = async (response, code) => {
      const body = Buffer.from(await response.arrayBuffer());
      if (body.length < 2 || body.length > 65536) throw new Error(code);
      try { return JSON.parse(body.toString("utf8")); } catch { throw new Error(code); }
    };
    const tokenResponse = await fetch(
      "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token",
      { headers: { "Metadata-Flavor": "Google" }, redirect: "error", signal: AbortSignal.timeout(60000) },
    );
    if (!tokenResponse.ok) throw new Error("PREFLIGHT_TOKEN_REQUEST_FAILED");
    const token = await boundedJson(tokenResponse, "PREFLIGHT_TOKEN_RESPONSE_INVALID");
    if (typeof token.access_token !== "string" || token.access_token.length < 20) {
      throw new Error("PREFLIGHT_TOKEN_RESPONSE_INVALID");
    }
    const uploadUrl = `https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(outputBucket)}/o`
      + `?uploadType=media&ifGenerationMatch=0&name=${encodeURIComponent(outputObject)}`;
    const uploadResponse = await fetch(uploadUrl, {
      method: "POST",
      headers: { authorization: `Bearer ${token.access_token}`, "content-type": "application/json; charset=utf-8" },
      body: bytes,
      redirect: "error",
      signal: AbortSignal.timeout(60000),
    });
    if (!uploadResponse.ok) throw new Error(uploadResponse.status === 412
      ? "PREFLIGHT_OUTPUT_ALREADY_EXISTS" : "PREFLIGHT_OUTPUT_UPLOAD_FAILED");
    const uploaded = await boundedJson(uploadResponse, "PREFLIGHT_OUTPUT_RESPONSE_INVALID");
    if (uploaded.bucket !== outputBucket || uploaded.name !== outputObject
      || !/^[1-9][0-9]*$/u.test(String(uploaded.generation || ""))) {
      throw new Error("PREFLIGHT_OUTPUT_RESPONSE_INVALID");
    }
    process.stdout.write(`${canonicalJson({
      status: "ok",
      object: `gs://${outputBucket}/${outputObject}#${uploaded.generation}`,
      sha256: sha256(bytes),
    })}\n`);
  })().catch((error) => {
    const code = typeof error?.message === "string" && /^[A-Z0-9_.:-]{3,160}$/u.test(error.message)
      ? error.message : "PRODUCTION_PREFLIGHT_JOB_FAILED";
    process.stderr.write(`${JSON.stringify({ status: "failed", code })}\n`);
    process.exitCode = 2;
  });
})();
