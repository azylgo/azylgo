#!/usr/bin/env node

import { readFile, writeFile } from "node:fs/promises";
import { resolve, sep } from "node:path";

const arguments_ = process.argv.slice(2);
if (arguments_.length !== 1 || !arguments_[0]?.trim()) {
  throw new Error("Usage: node scripts/strip-legacy-env.mjs <generated-wrangler.json>");
}

const workspaceRoot = resolve(process.cwd());
const target = resolve(workspaceRoot, arguments_[0]);
const isInsideWorkspace = target.startsWith(`${workspaceRoot}${sep}`);

if (!isInsideWorkspace || !target.toLowerCase().endsWith(".json")) {
  throw new Error("The Wrangler config must be a JSON file inside the current workspace.");
}

const parsed = JSON.parse(await readFile(target, "utf8"));
if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
  throw new Error("The generated Wrangler config must be a JSON object.");
}

delete parsed.legacy_env;
await writeFile(target, `${JSON.stringify(parsed, null, 2)}\n`, "utf8");
console.log("Generated Wrangler config normalized.");
