import { createHash } from "node:crypto";
import { RuntimeError } from "./errors.mjs";

function normalize(value, depth) {
  if (depth > 32) throw new RuntimeError("JSON_DEPTH_EXCEEDED", 422);
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new RuntimeError("NON_FINITE_NUMBER", 422);
    return Object.is(value, -0) ? 0 : value;
  }
  if (Array.isArray(value)) return value.map((item) => normalize(item, depth + 1));
  if (typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new RuntimeError("UNSUPPORTED_JSON_VALUE", 422);
  }
  const result = {};
  for (const key of Object.keys(value).sort()) {
    if (value[key] === undefined) throw new RuntimeError("UNDEFINED_JSON_VALUE", 422);
    result[key] = normalize(value[key], depth + 1);
  }
  return result;
}

export function canonicalJson(value) {
  return JSON.stringify(normalize(value, 0));
}

export function sha256Hex(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function sha256Digest(value) {
  const bytes = Buffer.isBuffer(value) || typeof value === "string" ? value : canonicalJson(value);
  return "sha256:" + sha256Hex(bytes);
}
