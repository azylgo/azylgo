import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  verifyPrivateAiVpcReleaseSpec,
  verifyPrivateAiVpcService,
} from "../scripts/verify-private-ai-vpc-service.mjs";

const SERVICE_ID = "0191dce4-9ab4-7ace-8ddd-eeeeeeeeeeee";

function exactService() {
  return {
    service_id: SERVICE_ID,
    name: "azylgo-private-ai-runtime",
    type: "http",
    https_port: 8443,
    tls_settings: { cert_verification_mode: "verify_full" },
    host: {
      hostname: null,
      ipv4: "10.82.0.7",
      ipv6: null,
      network: { tunnel_id: "0191dce4-9ab4-7fce-b660-8e5dec5172da" },
      resolver_network: null,
    },
  };
}

test("checked-in VPC release spec pins exact hostname, SAN and verify_full", async () => {
  const spec = JSON.parse(await readFile(
    new URL("../infra/cloudflare/private-ai-vpc-service.release.json", import.meta.url),
    "utf8",
  ));
  assert.equal(verifyPrivateAiVpcReleaseSpec(spec), spec);
});

test("live VPC release validation rejects hostname-skipping TLS and plaintext", () => {
  assert.deepEqual(verifyPrivateAiVpcService(exactService(), SERVICE_ID), {
    serviceId: SERVICE_ID,
    tls: "verify_full",
    httpsPort: 8443,
  });
  const verifyCa = exactService();
  verifyCa.tls_settings.cert_verification_mode = "verify_ca";
  assert.throws(() => verifyPrivateAiVpcService(verifyCa, SERVICE_ID), /verify both certificate chain/);
  const plaintext = exactService();
  plaintext.http_port = 8080;
  assert.throws(() => verifyPrivateAiVpcService(plaintext, SERVICE_ID), /plaintext HTTP/);
  const omittedDefaults = exactService();
  delete omittedDefaults.host.hostname;
  delete omittedDefaults.host.ipv6;
  delete omittedDefaults.host.resolver_network;
  assert.equal(verifyPrivateAiVpcService(omittedDefaults, SERVICE_ID).serviceId, SERVICE_ID);
  for (const [key, value] of [
    ["hostname", "dynamic.internal"],
    ["ipv6", "fd00::1"],
    ["resolver_network", { tunnel_id: "0191dce4-9ab4-7fce-b660-8e5dec5172da" }],
    ["unexpected", null],
  ]) {
    const dynamicTarget = exactService();
    dynamicTarget.host[key] = value;
    assert.throws(() => verifyPrivateAiVpcService(dynamicTarget, SERVICE_ID), /one fixed IPv4 address/);
  }
  assert.throws(
    () => verifyPrivateAiVpcService(exactService(), "0191dce4-9ab4-8ace-8ddd-eeeeeeeeeeee"),
    /service ID is invalid/,
  );
  assert.throws(
    () => verifyPrivateAiVpcService(exactService(), SERVICE_ID.replaceAll("-", "")),
    /service ID is invalid/,
  );
});
