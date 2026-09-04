import { createHash } from "node:crypto";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

function fail(code) {
  throw new Error(code);
}

function parseArgs(args) {
  const values = {};
  const allowed = new Set(["--wheelhouse", "--input", "--output"]);
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    const value = args[index + 1];
    if (!allowed.has(flag) || !value || value.startsWith("--") || values[flag]) fail("ARGUMENTS_INVALID");
    values[flag] = value;
  }
  if (Object.keys(values).length !== allowed.size) fail("ARGUMENTS_INCOMPLETE");
  return {
    wheelhouse: path.resolve(values["--wheelhouse"]),
    input: path.resolve(values["--input"]),
    output: path.resolve(values["--output"]),
  };
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function normalizeName(value) {
  return value.toLowerCase().replace(/[_.]+/g, "-");
}

function parseWheelFilename(filename) {
  if (!filename.endsWith(".whl") || filename.includes("/") || filename.includes("\\")) fail("WHEEL_NAME_INVALID");
  const parts = filename.slice(0, -4).split("-");
  if (parts.length < 5 || !/^[A-Za-z0-9_.]+$/.test(parts[0]) || !/^[A-Za-z0-9_.+!]+$/.test(parts[1])) {
    fail("WHEEL_NAME_INVALID");
  }
  return { name: normalizeName(parts[0]), version: parts[1] };
}

function directPins(source) {
  const pins = new Map();
  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^([A-Za-z0-9_.-]+)(?:\[([A-Za-z0-9_.-]+(?:,[A-Za-z0-9_.-]+)*)\])?==([A-Za-z0-9_.+!]+)$/.exec(line);
    if (!match) fail("DIRECT_REQUIREMENT_INVALID");
    const name = normalizeName(match[1]);
    if (pins.has(name)) fail("DIRECT_REQUIREMENT_DUPLICATE");
    const extras = match[2] ? match[2].split(",").map(normalizeName) : [];
    if (new Set(extras).size !== extras.length) fail("DIRECT_REQUIREMENT_EXTRAS_DUPLICATE");
    pins.set(name, { extras, version: match[3] });
  }
  if (pins.size === 0) fail("DIRECT_REQUIREMENTS_EMPTY");
  return pins;
}

export async function materializeWheelLock({ wheelhouse, input, output }) {
  const [directory, inputBytes] = await Promise.all([readdir(wheelhouse, { withFileTypes: true }), readFile(input)]);
  if (directory.length === 0 || directory.some((entry) => !entry.isFile() || !entry.name.endsWith(".whl"))) {
    fail("WHEELHOUSE_NOT_EXACT");
  }
  const records = [];
  const seen = new Set();
  for (const entry of directory) {
    const identity = parseWheelFilename(entry.name);
    if (seen.has(identity.name)) fail("WHEEL_DISTRIBUTION_DUPLICATE");
    seen.add(identity.name);
    const target = path.join(wheelhouse, entry.name);
    const [bytes, metadata] = await Promise.all([readFile(target), stat(target)]);
    if (!metadata.isFile() || metadata.size < 1 || bytes.byteLength !== metadata.size) fail("WHEEL_INVALID");
    records.push({ ...identity, filename: entry.name, bytes: metadata.size, sha256: sha256(bytes) });
  }
  records.sort((left, right) => left.name.localeCompare(right.name));
  const pins = directPins(inputBytes.toString("utf8"));
  for (const [name, { version }] of pins) {
    const record = records.find((candidate) => candidate.name === name);
    if (!record || record.version !== version) fail("DIRECT_PIN_NOT_RESOLVED:" + name);
  }
  const header = [
    "# Generated from specialist-runtime.requirements.in for CPython 3.12 linux/amd64.",
    "# Input SHA-256: " + sha256(inputBytes),
    "# Wheel count: " + records.length,
    "# Every hash is the exact wheel selected by the reviewed cross-platform resolver.",
  ];
  const body = records.map((record) => {
    const extras = pins.get(record.name)?.extras || [];
    const requirement = extras.length > 0 ? `${record.name}[${extras.join(",")}]` : record.name;
    return `${requirement}==${record.version} --hash=sha256:${record.sha256}`;
  });
  await writeFile(output, [...header, "", ...body, ""].join("\n"), { encoding: "utf8", flag: "wx" });
  return Object.freeze({
    schemaVersion: "azylgo.private-ai.specialist-wheel-lock.v1",
    inputSha256: sha256(inputBytes),
    lockSha256: sha256(Buffer.from([...header, "", ...body, ""].join("\n"), "utf8")),
    wheelCount: records.length,
    totalBytes: records.reduce((sum, record) => sum + record.bytes, 0),
  });
}

export async function main(args = process.argv.slice(2)) {
  const result = await materializeWheelLock(parseArgs(args));
  process.stdout.write(JSON.stringify(result) + "\n");
}

const invokedDirectly = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (invokedDirectly) {
  main().catch((error) => {
    process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
    process.exitCode = 2;
  });
}
