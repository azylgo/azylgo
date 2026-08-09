import {
  INTAKE_DOCUMENT_PRESIGN_SECONDS,
  IntakeDocumentError,
} from "./intake-documents";

export const INTAKE_DOCUMENT_R2_REQUIRED_SETTINGS = [
  "INTAKE_R2_ACCOUNT_ID",
  "INTAKE_R2_BUCKET_NAME",
  "INTAKE_R2_S3_ACCESS_KEY_ID",
  "INTAKE_R2_S3_SECRET_ACCESS_KEY",
] as const;

export type IntakeDocumentR2Config = {
  accountId: string;
  bucketName: string;
  accessKeyId: string;
  secretAccessKey: string;
  jurisdiction: "eu" | "default";
};

export type IntakeDocumentR2SettingSource = Partial<Record<
  (typeof INTAKE_DOCUMENT_R2_REQUIRED_SETTINGS)[number],
  string | undefined
>> & { INTAKE_R2_JURISDICTION?: string | undefined };

export type IntakeDocumentPresignedPut = {
  method: "PUT";
  url: string;
  headers: Record<string, string>;
  expiresAt: string;
};

const encoder = new TextEncoder();
const ACCOUNT_ID_PATTERN = /^[a-f0-9]{32}$/i;
const BUCKET_NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])?$/;
const ACCESS_KEY_PATTERN = /^[A-Za-z0-9]{16,128}$/;

function configurationError() {
  return new IntakeDocumentError(
    "UPLOAD_CONFIGURATION_UNAVAILABLE",
    "Direct upload configuration is unavailable.",
    503,
    false,
  );
}

export function resolveIntakeDocumentR2Config(
  source: IntakeDocumentR2SettingSource,
): IntakeDocumentR2Config {
  const accountId = source.INTAKE_R2_ACCOUNT_ID?.trim() ?? "";
  const bucketName = source.INTAKE_R2_BUCKET_NAME?.trim() ?? "";
  const accessKeyId = source.INTAKE_R2_S3_ACCESS_KEY_ID?.trim() ?? "";
  const secretAccessKey = source.INTAKE_R2_S3_SECRET_ACCESS_KEY?.trim() ?? "";
  const jurisdiction = source.INTAKE_R2_JURISDICTION?.trim().toLowerCase() || "eu";

  if (
    !ACCOUNT_ID_PATTERN.test(accountId)
    || !BUCKET_NAME_PATTERN.test(bucketName)
    || !ACCESS_KEY_PATTERN.test(accessKeyId)
    || secretAccessKey.length < 16
    || (jurisdiction !== "eu" && jurisdiction !== "default")
  ) {
    throw configurationError();
  }

  return { accountId, bucketName, accessKeyId, secretAccessKey, jurisdiction };
}

function awsEncode(value: string) {
  return encodeURIComponent(value).replace(/[!'()*]/g, (character) => (
    "%" + character.charCodeAt(0).toString(16).toUpperCase()
  ));
}

function asciiCompare(left: string, right: string) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function canonicalPath(bucketName: string, objectKey: string) {
  const segments = [bucketName, ...objectKey.split("/")];
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    throw configurationError();
  }
  return "/" + segments.map(awsEncode).join("/");
}

function canonicalQuery(entries: ReadonlyArray<readonly [string, string]>) {
  return entries
    .map(([name, value]) => [awsEncode(name), awsEncode(value)] as const)
    .sort(([leftName, leftValue], [rightName, rightValue]) => (
      asciiCompare(leftName, rightName) || asciiCompare(leftValue, rightValue)
    ))
    .map(([name, value]) => name + "=" + value)
    .join("&");
}

function hex(bytes: ArrayBuffer) {
  return Array.from(new Uint8Array(bytes), (value) => value.toString(16).padStart(2, "0")).join("");
}

async function sha256(value: string) {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}

async function hmac(key: ArrayBuffer, value: string) {
  const imported = await crypto.subtle.importKey(
    "raw",
    key,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return crypto.subtle.sign("HMAC", imported, encoder.encode(value));
}

async function signingKey(secret: string, dateStamp: string) {
  const dateKey = await hmac(encoder.encode("AWS4" + secret).buffer, dateStamp);
  const regionKey = await hmac(dateKey, "auto");
  const serviceKey = await hmac(regionKey, "s3");
  return hmac(serviceKey, "aws4_request");
}

function amzTimestamp(date: Date) {
  return date.toISOString().replace(/[:-]|\.\d{3}/g, "");
}

function normalizeHeaders(
  hostname: string,
  headers: Readonly<Record<string, string>>,
) {
  const normalized = new Map<string, string>([["host", hostname]]);
  for (const [rawName, rawValue] of Object.entries(headers)) {
    const name = rawName.trim().toLowerCase();
    const value = rawValue.trim().replace(/\s+/g, " ");
    if (
      !/^[a-z0-9-]+$/.test(name)
      || name === "host"
      || name === "authorization"
      || name === "content-length"
      || !value
      || /[\r\n]/.test(rawValue)
    ) {
      throw configurationError();
    }
    normalized.set(name, value);
  }
  return [...normalized.entries()].sort(([left], [right]) => asciiCompare(left, right));
}

export async function presignIntakeDocumentR2Put(input: {
  config: IntakeDocumentR2Config;
  objectKey: string;
  headers?: Readonly<Record<string, string>>;
  query?: Readonly<Record<string, string>>;
  now?: Date;
  expiresSeconds?: number;
}): Promise<IntakeDocumentPresignedPut> {
  const now = input.now ?? new Date();
  if (!Number.isFinite(now.getTime())) throw configurationError();
  const expiresSeconds = input.expiresSeconds ?? INTAKE_DOCUMENT_PRESIGN_SECONDS;
  if (!Number.isInteger(expiresSeconds) || expiresSeconds < 1 || expiresSeconds > 900) {
    throw configurationError();
  }

  const timestamp = amzTimestamp(now);
  const dateStamp = timestamp.slice(0, 8);
  const credentialScope = dateStamp + "/auto/s3/aws4_request";
  const hostname = input.config.accountId
    + (input.config.jurisdiction === "eu" ? ".eu" : "")
    + ".r2.cloudflarestorage.com";
  const pathname = canonicalPath(input.config.bucketName, input.objectKey);
  const signedHeaderEntries = normalizeHeaders(hostname, input.headers ?? {});
  const signedHeaders = signedHeaderEntries.map(([name]) => name).join(";");
  const canonicalHeaders = signedHeaderEntries.map(([name, value]) => name + ":" + value + "\n").join("");
  const operationEntries = Object.entries(input.query ?? {}).map(
    ([name, value]) => [name, value] as const,
  );
  const authEntries = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Content-Sha256", "UNSIGNED-PAYLOAD"],
    ["X-Amz-Credential", input.config.accessKeyId + "/" + credentialScope],
    ["X-Amz-Date", timestamp],
    ["X-Amz-Expires", String(expiresSeconds)],
    ["X-Amz-SignedHeaders", signedHeaders],
  ] as const;
  const unsignedQuery = canonicalQuery([...operationEntries, ...authEntries]);
  const canonicalRequest = [
    "PUT",
    pathname,
    unsignedQuery,
    canonicalHeaders,
    signedHeaders,
    "UNSIGNED-PAYLOAD",
  ].join("\n");
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    timestamp,
    credentialScope,
    await sha256(canonicalRequest),
  ].join("\n");
  const signature = hex(await hmac(
    await signingKey(input.config.secretAccessKey, dateStamp),
    stringToSign,
  ));
  const url = "https://" + hostname + pathname + "?" + unsignedQuery
    + "&X-Amz-Signature=" + signature;

  return {
    method: "PUT",
    url,
    headers: Object.fromEntries(
      signedHeaderEntries.filter(([name]) => name !== "host"),
    ),
    expiresAt: new Date(now.getTime() + expiresSeconds * 1000).toISOString(),
  };
}
