import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  createInternalServiceAuthHeaders,
  verifyInternalServiceRequest,
} from "../lib/server/internal-service-auth.ts";
import notificationWorker from "../worker/notifications-entry.ts";
import { notificationEmailMessages } from "../shared/i18n/notification-email.ts";

const NOW = Date.parse("2026-09-01T09:30:00.000Z");
const SECRET = "notification-service-test-secret-that-is-at-least-32-bytes";
const NONCE = "nonce_1234567890abcdef";
const RESOLVE_PATH = "/api/internal/notifications/resolve";

async function signedRequest(payload, {
  hostname = "azylgo.internal",
  pathname = RESOLVE_PATH,
  now = NOW,
} = {}) {
  const auth = await createInternalServiceAuthHeaders({
    service: "notifications",
    pathname,
    payload,
    secret: SECRET,
    now,
    nonce: NONCE,
  });
  return new Request(`https://${hostname}${pathname}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...auth },
    body: JSON.stringify(payload),
  });
}

test("internal notification HMAC binds service, path, timestamp, nonce and canonical payload", async () => {
  const payload = { schemaVersion: 1, jobId: "job_1234567890123456" };
  const request = await signedRequest(payload);
  assert.equal(await verifyInternalServiceRequest(request, payload, {
    service: "notifications",
    pathname: RESOLVE_PATH,
    secret: SECRET,
    now: NOW,
  }), true);
  assert.equal(await verifyInternalServiceRequest(request, { ...payload, jobId: "job_9999999999999999" }, {
    service: "notifications",
    pathname: RESOLVE_PATH,
    secret: SECRET,
    now: NOW,
  }), false);
  assert.equal(await verifyInternalServiceRequest(request, payload, {
    service: "notifications",
    pathname: RESOLVE_PATH,
    secret: SECRET,
    now: NOW + 120_001,
  }), false);

  const changed = new Request(request, {
    headers: new Headers(request.headers),
  });
  changed.headers.set("x-azylgo-service-signature", "0".repeat(64));
  assert.equal(await verifyInternalServiceRequest(changed, payload, {
    service: "notifications",
    pathname: RESOLVE_PATH,
    secret: SECRET,
    now: NOW,
  }), false);
});

test("notification resolver and completion routes stay unreachable through the public custom domain", async () => {
  const resolvePayload = { schemaVersion: 1, jobId: "job_1234567890123456" };
  const publicResolve = await signedRequest(resolvePayload, { hostname: "azylgo.pl" });
  assert.equal(await verifyInternalServiceRequest(publicResolve, resolvePayload, {
    service: "notifications",
    pathname: RESOLVE_PATH,
    secret: SECRET,
    now: NOW,
  }), false);

  const completePath = "/api/internal/notifications/complete";
  const completePayload = {
    schemaVersion: 1,
    jobId: "job_1234567890123456",
    deliveryToken: "delivery_token_1234567890123456789012345678901234567890",
    outcome: "sent",
  };
  const publicComplete = await signedRequest(completePayload, {
    hostname: "azylgo.pl",
    pathname: completePath,
  });
  assert.equal(await verifyInternalServiceRequest(publicComplete, completePayload, {
    service: "notifications",
    pathname: completePath,
    secret: SECRET,
    now: NOW,
  }), false);

  const [resolver, completion] = await Promise.all([
    readFile(new URL("../app/api/internal/notifications/resolve/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/internal/notifications/complete/route.ts", import.meta.url), "utf8"),
  ]);
  for (const route of [resolver, completion]) {
    assert.match(route, /url\.hostname !==? "azylgo\.internal"|url\.hostname === "azylgo\.internal"/);
    assert.match(route, /verifyInternalServiceRequest\(request/);
    assert.match(route, /return problem\("NOT_FOUND", 404\)/);
  }
});

test("notification resolver preserves all product locales and both service calls require HMAC", async () => {
  const [resolver, worker, config, manifest, workflow] = await Promise.all([
    readFile(new URL("../app/api/internal/notifications/resolve/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../worker/notifications-entry.ts", import.meta.url), "utf8"),
    readFile(new URL("../infra/cloudflare/notifications.wrangler.jsonc", import.meta.url), "utf8").then(JSON.parse),
    readFile(new URL("../infra/cloudflare/resource-manifest.json", import.meta.url), "utf8").then(JSON.parse),
    readFile(new URL("../.github/workflows/deploy-cloudflare-production.yml", import.meta.url), "utf8"),
  ]);
  assert.match(resolver, /locale: resolveAzylGoLocale\(row\.language_tag\)/);
  assert.doesNotMatch(resolver, /startsWith\("en"\) \? "en" : "pl"/);
  assert.equal(worker.match(/createInternalServiceAuthHeaders\(/g)?.length, 2);
  assert.deepEqual(config.services, [{ binding: "NOTIFICATION_RESOLVER", service: "azylgo" }]);
  assert.deepEqual(config.secrets_store_secrets, [{
    binding: "INTERNAL_NOTIFICATION_HMAC_SECRET",
    store_id: "__SECRETS_STORE_ID__",
    secret_name: "azylgo-internal-notification-hmac",
  }]);
  assert.deepEqual(manifest.internalServiceAuth, {
    notificationResolver: "service-binding-plus-hmac",
    secretName: "azylgo-internal-notification-hmac",
    publicHostnameRejected: true,
  });
  assert.match(workflow, /binding: "INTERNAL_NOTIFICATION_HMAC_SECRET"/);
  assert.match(workflow, /secret_name: "azylgo-internal-notification-hmac"/);
  assert.match(workflow, /Production internal notification HMAC binding verification failed/);
});

test("notification queue keeps the service-binding path and signs both resolver calls", async () => {
  const verifiedPaths = [];
  const sent = [];
  let acknowledgements = 0;
  let retries = 0;
  const deliveryToken = "delivery_token_1234567890123456789012345678901234567890";
  const resolver = {
    async fetch(request) {
      const payload = await request.json();
      const pathname = new URL(request.url).pathname;
      assert.equal(await verifyInternalServiceRequest(request, payload, {
        service: "notifications",
        pathname,
        secret: SECRET,
      }), true);
      verifiedPaths.push(pathname);
      if (pathname === RESOLVE_PATH) {
        return new Response(JSON.stringify({
          classification: "generic",
          from: "no-reply@auth.azylgo.pl",
          recipient: "person@example.org",
          template: "action_required",
          locale: "uk",
          deliveryToken,
        }), { headers: { "content-type": "application/json" } });
      }
      assert.equal(pathname, "/api/internal/notifications/complete");
      assert.equal(payload.outcome, "sent");
      return new Response(null, { status: 204 });
    },
  };
  const NativeRequest = globalThis.Request;
  globalThis.Request = class extends NativeRequest {
    constructor(input, init) {
      super(input, init?.body instanceof ReadableStream ? { ...init, duplex: "half" } : init);
    }
  };
  try {
    await notificationWorker.queue({
      messages: [{
        body: { schemaVersion: 1, jobId: "job_1234567890123456" },
        ack() { acknowledgements += 1; },
        retry() { retries += 1; },
      }],
    }, {
      NOTIFICATION_RESOLVER: resolver,
      NOTIFY_EMAIL: { async send(message) { sent.push(message); } },
      NOTIFICATION_FROM: "no-reply@auth.azylgo.pl",
      INTERNAL_NOTIFICATION_HMAC_SECRET: { async get() { return SECRET; } },
    });
  } finally {
    globalThis.Request = NativeRequest;
  }

  assert.equal(retries, 0, JSON.stringify({ verifiedPaths, sent, acknowledgements }));
  assert.deepEqual(verifiedPaths, [
    "/api/internal/notifications/resolve",
    "/api/internal/notifications/complete",
  ]);
  assert.deepEqual(sent, [{
    from: "no-reply@auth.azylgo.pl",
    to: "person@example.org",
    ...notificationEmailMessages("uk").action_required,
  }]);
  assert.equal(acknowledgements, 1);
});
