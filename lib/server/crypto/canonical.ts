function normalizeJson(value: unknown): unknown {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("Non-finite values cannot be hashed.");
    return value;
  }
  if (Array.isArray(value)) return value.map(normalizeJson);
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record).sort().map((key) => [key, normalizeJson(record[key])]),
    );
  }
  throw new TypeError("Unsupported value in canonical JSON.");
}

export function canonicalJson(value: unknown) {
  return JSON.stringify(normalizeJson(value));
}

export async function sha256Hex(value: string | Uint8Array) {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
  const material = new Uint8Array(bytes.byteLength);
  material.set(bytes);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", material.buffer));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
