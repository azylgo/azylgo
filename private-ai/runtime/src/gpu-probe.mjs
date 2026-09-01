import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { RuntimeError } from "./errors.mjs";

const execute = promisify(execFile);

export async function probeNvidiaGpus(executable = "nvidia-smi") {
  let stdout;
  try {
    ({ stdout } = await execute(executable, [
      "--query-gpu=index,name,memory.total",
      "--format=csv,noheader,nounits",
    ], { encoding: "utf8", timeout: 15000, windowsHide: true, maxBuffer: 65536 }));
  } catch (error) {
    throw new RuntimeError("GPU_PROBE_FAILED", 503, { cause: error });
  }
  const inventory = stdout.trim().split(/\r?\n/).filter(Boolean).map((line) => {
    const match = /^(\d+)\s*,\s*(.+?)\s*,\s*(\d+)$/.exec(line);
    if (!match) throw new RuntimeError("GPU_PROBE_INVALID", 503);
    return { index: Number(match[1]), name: match[2], memoryTotalMiB: Number(match[3]) };
  });
  if (inventory.length < 1) throw new RuntimeError("GPU_PROBE_EMPTY", 503);
  return inventory;
}
