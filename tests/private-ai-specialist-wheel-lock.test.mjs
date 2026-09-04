import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { materializeWheelLock } from "../private-ai/release/cloud-run-images/materialize-specialist-wheel-lock.mjs";

test("specialist wheel lock binds every resolved wheel and every direct pin", async () => {
  const directory = await mkdtemp(join(tmpdir(), "azylgo-wheel-lock-"));
  const wheelhouse = join(directory, "wheelhouse");
  await mkdir(wheelhouse);
  const input = join(directory, "requirements.in");
  const output = join(directory, "requirements.lock");
  await writeFile(input, "Example_Package[ocr,table]==1.2.3\ndependency==4.5.6\n", "utf8");
  await writeFile(join(wheelhouse, "example_package-1.2.3-py3-none-any.whl"), "wheel-a", "utf8");
  await writeFile(join(wheelhouse, "dependency-4.5.6-cp312-cp312-manylinux_2_28_x86_64.whl"), "wheel-b", "utf8");
  const result = await materializeWheelLock({ wheelhouse, input, output });
  const lock = await readFile(output, "utf8");
  assert.equal(result.wheelCount, 2);
  assert.match(result.inputSha256, /^[a-f0-9]{64}$/);
  assert.match(result.lockSha256, /^[a-f0-9]{64}$/);
  assert.match(lock, /dependency==4\.5\.6 --hash=sha256:[a-f0-9]{64}/);
  assert.match(lock, /example-package\[ocr,table\]==1\.2\.3 --hash=sha256:[a-f0-9]{64}/);
  await assert.rejects(
    materializeWheelLock({ wheelhouse, input, output }),
    /EEXIST/,
  );
});
