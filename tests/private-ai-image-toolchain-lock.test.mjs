import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { validateReleaseSpec } from "../private-ai/release/cloud-run-images/validate-image-release-spec.mjs";

const root = new URL("../", import.meta.url);
const readBytes = (path) => readFile(new URL(path, root));
const readJson = async (path) => JSON.parse((await readBytes(path)).toString("utf8"));
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

test("private-AI image toolchain is locked to independently verified bytes", async () => {
  const [spec, lock, requirementsInput, requirementsLock] = await Promise.all([
    readJson("private-ai/release/cloud-run-images/image-release-spec.json"),
    readJson("private-ai/release/cloud-run-images/toolchain-lock.json"),
    readBytes("private-ai/release/cloud-run-images/specialist-runtime.requirements.in"),
    readBytes("private-ai/release/cloud-run-images/specialist-runtime.requirements.lock"),
  ]);

  assert.equal(lock.schemaVersion, "azylgo.private-ai.image-toolchain-lock.v1");
  assert.equal(lock.platform, "linux/amd64");
  assert.deepEqual(Object.keys(lock.tools).sort(), ["buildx", "cosign", "syft"]);

  assert.equal(lock.tools.buildx.sha256,
    "b13bee81c3db12a4be7d0b9d042b64d0dd9ed116f7674dfac0ffdf2a71acfe3d");
  assert.equal(lock.tools.buildx.officialChecksums.assetSha256, lock.tools.buildx.sha256);
  assert.ok(lock.tools.buildx.verification.includes("official-checksums-entry-match"));
  assert.equal(spec.toolchain.buildx.sha256, lock.tools.buildx.sha256);

  assert.equal(lock.tools.cosign.sha256,
    "4629c757b7618056f8ddd7e2625ae9fdd94c0372a65049520bc7d9df9efc7f71");
  assert.ok(lock.tools.cosign.verification.includes("sigstore-bundle-verified"));
  assert.equal(lock.tools.cosign.sigstoreBundle.certificateIdentity,
    "keyless@projectsigstore.iam.gserviceaccount.com");
  assert.equal(spec.toolchain.cosign.sha256, lock.tools.cosign.sha256);

  assert.equal(lock.tools.syft.archiveSha256,
    "8fcb33017a0dc1058298c923c436d19dfa68ae93968e0b423248542e3afb9fc3");
  assert.equal(lock.tools.syft.binarySha256,
    "abca2def61de9952fa06d3977bb1e064818facb9badfce502b450d3d6846a91f");
  assert.equal(lock.tools.syft.officialChecksums.assetSha256, lock.tools.syft.archiveSha256);
  assert.ok(lock.tools.syft.verification.includes("signed-checksums-verified"));
  assert.equal(spec.toolchain.syft.archiveSha256, lock.tools.syft.archiveSha256);
  assert.equal(spec.toolchain.syft.binarySha256, lock.tools.syft.binarySha256);

  assert.match(lock.executorImage.reference,
    /^cimg\/gcp:2026\.07\.1@sha256:[a-f0-9]{64}$/);
  assert.equal(lock.executorImage.reference, spec.cloudBuildExecution.executorImage);
  assert.equal(lock.executorImage.manifestDigest,
    "sha256:d2dca4da0c46ab4aa0760d14b9260229a40b75ec9842136201ab63af99686526");
  assert.equal(lock.executorImage.configDigest,
    "sha256:a18cf03733b648df58ecf7bb7c9e21c4377aadaa34849467c499a2becb99141c");
  assert.deepEqual(Object.keys(lock.executorImage.runtimeEvidence).sort(), ["docker", "gcloud", "node", "tar"]);
  assert.equal(lock.executorImage.platform, spec.platform);

  assert.equal(lock.buildkitImage.version, "0.20.0");
  assert.equal(lock.buildkitImage.reference, spec.toolchain.buildkit.reference);
  assert.equal(lock.buildkitImage.indexDigest,
    "sha256:2c59b0a95f5b2dc103814d69f695a61f131e75f3150ab58ea8afecd75e3d1f9a");
  assert.equal(lock.buildkitImage.platformManifestDigest,
    "sha256:a0d92faca92274d3d5326ce911b9ec7bb89e4ce86596de38c836777353f35049");
  assert.ok(lock.buildkitImage.verification.includes("buildx-v0.21.2-go-mod-version-match"));

  assert.equal(sha256(requirementsInput), lock.specialistWheelLock.requirementsInputSha256);
  assert.equal(sha256(requirementsLock), lock.specialistWheelLock.requirementsLockSha256);
  assert.equal(spec.specialistRuntime.requirementsLock, lock.specialistWheelLock.requirementsLock);
  assert.equal(spec.specialistRuntime.requirementsLockSha256, lock.specialistWheelLock.requirementsLockSha256);
  assert.equal(spec.specialistRuntime.requiredDirectPackages.torch, lock.specialistWheelLock.torchCpuWheel.version);
  assert.equal(lock.specialistWheelLock.torchCpuWheel.asset,
    "torch-2.13.0+cpu-cp312-cp312-manylinux_2_28_x86_64.whl");
  assert.equal(lock.specialistWheelLock.torchCpuWheel.sourcePage,
    "https://download.pytorch.org/whl/cpu/torch/");
  assert.equal(lock.specialistWheelLock.torchCpuWheel.url,
    "https://download-r2.pytorch.org/whl/cpu/torch-2.13.0%2Bcpu-cp312-cp312-manylinux_2_28_x86_64.whl");
  assert.equal(lock.specialistWheelLock.torchCpuWheel.sha256,
    "4ca4a9394b0c771238a4f73590fdbbc4debad85ed0fa63d026ae1b085da7d6e2");
  assert.equal(lock.specialistWheelLock.torchCpuWheel.sizeBytes, 191817609);
  assert.deepEqual(lock.specialistWheelLock.torchCpuWheel.metadata, {
    requiresPython: ">=3.10",
    cudaDependencies: false,
  });
  assert.ok(lock.specialistWheelLock.torchCpuWheel.verification.includes("official-index-sha256-fragment-match"));
  assert.ok(lock.specialistWheelLock.torchCpuWheel.verification.includes("independent-local-sha256"));
  assert.ok(lock.specialistWheelLock.torchCpuWheel.verification.includes("embedded-metadata-no-cuda-dependencies"));
  assert.match(requirementsInput.toString("utf8"), /^torch==2\.13\.0\+cpu$/m);
  assert.match(requirementsLock.toString("utf8"),
    /^torch==2\.13\.0\+cpu --hash=sha256:4ca4a9394b0c771238a4f73590fdbbc4debad85ed0fa63d026ae1b085da7d6e2$/m);
  assert.doesNotMatch(requirementsLock.toString("utf8"), /^(?:cuda-bindings|cuda-toolkit|nvidia-[^=]+|triton)==/m);
  assert.match(requirementsInput.toString("utf8"), /^paddlex\[ocr\]==3\.7\.2$/m);
  assert.match(requirementsLock.toString("utf8"),
    /^paddlex\[ocr\]==3\.7\.2 --hash=sha256:f1678bf650bbaccfd8f0d4e49d0ae631b4685c829fdae6e802ccd90d4fcb9a7f$/m);
  assert.equal(lock.specialistWheelLock.wheelCount, 104);
  assert.equal(lock.specialistWheelLock.wheelBytes, 609274088);

  for (const resolved of [
    "SPECIALIST_TRANSITIVE_WHEEL_LOCK_NOT_RECORDED",
    "COSIGN_BINARY_DIGEST_NOT_RECORDED",
    "SYFT_ARCHIVE_DIGEST_NOT_RECORDED",
    "SYFT_BINARY_DIGEST_NOT_RECORDED",
    "BUILDX_BINARY_DIGEST_NOT_RECORDED",
    "CLOUD_BUILD_EXECUTOR_IMAGE_DIGEST_NOT_RECORDED",
    "BUILDKIT_IMAGE_DIGEST_NOT_RECORDED",
  ]) {
    assert.equal(spec.activation.blockers.includes(resolved), false, resolved);
  }
  assert.equal(spec.activation.allowed, false);

  const validation = await validateReleaseSpec({
    spec,
    repositoryRoot: fileURLToPath(root),
  });
  assert.deepEqual(validation.blockers, spec.activation.blockers);
});
