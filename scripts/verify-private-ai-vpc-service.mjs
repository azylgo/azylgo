import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const ACCOUNT_ID = /^[a-f0-9]{32}$/;
const SERVICE_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-7][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const ORIGIN_HOSTNAME = "private-ai-origin.azylgo.pl";

function isPrivateIpv4(value) {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(value)) return false;
  const octets = value.split(".").map(Number);
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return false;
  return octets[0] === 10
    || (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31)
    || (octets[0] === 192 && octets[1] === 168);
}

export function verifyPrivateAiVpcReleaseSpec(spec) {
  assert.deepEqual(spec, {
    schemaVersion: "azylgo.private-ai.vpc-service-release.v1",
    serviceName: "azylgo-private-ai-runtime",
    type: "http",
    httpPort: null,
    httpsPort: 8443,
    workerRequestHostname: ORIGIN_HOSTNAME,
    certificate: {
      verificationMode: "verify_full",
      requiredSanMode: "exact-single-dns",
      requiredSan: ORIGIN_HOSTNAME,
      trustedIssuer: "public-ca",
    },
  });
  return spec;
}

export function verifyPrivateAiVpcService(service, expectedServiceId) {
  assert.match(expectedServiceId, SERVICE_ID, "private AI VPC service ID is invalid");
  assert.equal(service?.service_id, expectedServiceId, "private AI VPC service ID changed");
  assert.equal(service?.name, "azylgo-private-ai-runtime", "private AI VPC service name changed");
  assert.equal(service?.type, "http", "private AI VPC service must use HTTP semantics");
  assert.equal(service?.https_port, 8443, "private AI VPC service must expose HTTPS 8443 only");
  assert.ok(service?.http_port === null || service?.http_port === undefined,
    "private AI VPC service must not expose plaintext HTTP");
  assert.deepEqual(service?.tls_settings, { cert_verification_mode: "verify_full" },
    "private AI VPC service must explicitly verify both certificate chain and request hostname");
  assert.ok(isPrivateIpv4(service?.host?.ipv4 ?? ""), "private AI VPC service must target one private IPv4 address");
  assert.match(service?.host?.network?.tunnel_id ?? "", SERVICE_ID, "private AI VPC service tunnel ID is invalid");
  assert.ok(Object.hasOwn(service.host, "ipv4") && Object.hasOwn(service.host, "network")
    && Object.keys(service.host).every((key) =>
      ["hostname", "ipv4", "ipv6", "network", "resolver_network"].includes(key))
    && service.host.hostname == null
    && service.host.ipv6 == null
    && service.host.resolver_network == null,
    "private AI VPC target must be one fixed IPv4 address, not dynamic hostname resolution");
  assert.deepEqual(Object.keys(service.host.network), ["tunnel_id"],
    "private AI VPC target must use one exact tunnel");
  return { serviceId: expectedServiceId, tls: "verify_full", httpsPort: 8443 };
}

async function readBoundedJson(response, maximumBytes = 64 * 1024) {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maximumBytes) throw new Error("Cloudflare VPC response is too large");
  if (!response.body) throw new Error("Cloudflare VPC response body is missing");
  const reader = response.body.getReader();
  const chunks = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > maximumBytes) {
      await reader.cancel();
      throw new Error("Cloudflare VPC response is too large");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } finally {
    bytes.fill(0);
  }
}

export async function verifyLivePrivateAiVpcService({
  accountId = process.env.CLOUDFLARE_ACCOUNT_ID,
  serviceId = process.env.AZYLGO_PRIVATE_AI_VPC_SERVICE_ID,
  token = process.env.CLOUDFLARE_API_TOKEN,
  fetcher = fetch,
} = {}) {
  assert.match(accountId ?? "", ACCOUNT_ID, "CLOUDFLARE_ACCOUNT_ID is invalid");
  assert.match(serviceId ?? "", SERVICE_ID, "AZYLGO_PRIVATE_AI_VPC_SERVICE_ID is invalid");
  assert.ok(typeof token === "string" && token.length >= 20 && token.length <= 2048,
    "CLOUDFLARE_API_TOKEN is unavailable");
  const response = await fetcher(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/connectivity/directory/services/${serviceId}`,
    {
      headers: { authorization: `Bearer ${token}` },
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    },
  );
  if (!response.ok) throw new Error(`Cloudflare VPC service lookup failed with HTTP ${response.status}`);
  const envelope = await readBoundedJson(response);
  assert.equal(envelope?.success, true, "Cloudflare VPC service lookup was unsuccessful");
  assert.deepEqual(envelope?.errors, [], "Cloudflare VPC service lookup returned errors");
  return verifyPrivateAiVpcService(envelope?.result, serviceId);
}

export async function main(args = process.argv.slice(2)) {
  if (args.length > 1 || (args.length === 1 && args[0] !== "--live")) {
    throw new Error("Usage: node scripts/verify-private-ai-vpc-service.mjs [--live]");
  }
  const spec = JSON.parse(await readFile(
    new URL("../infra/cloudflare/private-ai-vpc-service.release.json", import.meta.url),
    "utf8",
  ));
  verifyPrivateAiVpcReleaseSpec(spec);
  const live = args[0] === "--live" ? await verifyLivePrivateAiVpcService() : null;
  console.log(JSON.stringify({ ok: true, live }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
