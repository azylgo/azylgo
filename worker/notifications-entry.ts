import { cancelResponseBody, parseOpaqueJobMessage, readBoundedJson } from "../lib/infra/contracts";
import { recordSafeTelemetry } from "../lib/infra/safe-observability";
import { resolveAzylGoLocale, type AzylGoLocale } from "../lib/azylgo-locale";
import {
  createInternalServiceAuthHeaders,
  readInternalServiceSecret,
  type SecretBinding,
} from "../lib/server/internal-service-auth";
import {
  isNotificationTemplateKey,
  notificationEmailMessages,
  type NotificationTemplateKey,
} from "../shared/i18n/notification-email";

type Metrics = { writeDataPoint(point: { blobs?: string[]; doubles?: number[]; indexes?: string[] }): void };
type InternalFetcher = { fetch(request: Request): Promise<Response> };
type EmailBinding = {
  send(message: { from: string; to: string; subject: string; text: string }): Promise<unknown>;
};
type NotificationEnv = {
  NOTIFICATION_RESOLVER: InternalFetcher;
  NOTIFY_EMAIL: EmailBinding;
  NOTIFICATIONS_METRICS?: Metrics;
  NOTIFICATION_FROM: string;
  INTERNAL_NOTIFICATION_HMAC_SECRET: SecretBinding;
};

type GenericNotification = Readonly<{
  classification: "generic";
  from: string;
  recipient: string;
  template: NotificationTemplateKey;
  locale: AzylGoLocale;
  subject: string;
  text: string;
  deliveryToken: string;
}>;

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}$/;
const LOCALE_TAG = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/;

function parseGenericNotification(value: unknown, configuredFrom: string): GenericNotification {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("INVALID_NOTIFICATION");
  const record = value as Record<string, unknown>;
  if (
    Object.keys(record).length !== 6
    || record.classification !== "generic"
    || record.from !== configuredFrom
    || typeof record.recipient !== "string"
    || !EMAIL.test(record.recipient)
    || typeof record.locale !== "string"
    || !LOCALE_TAG.test(record.locale)
    || !isNotificationTemplateKey(record.template)
    || typeof record.deliveryToken !== "string"
    || !/^[A-Za-z0-9_-]{40,200}$/.test(record.deliveryToken)
  ) throw new Error("INVALID_NOTIFICATION");
  const locale = resolveAzylGoLocale(record.locale);
  const template = record.template;
  const { subject, text } = notificationEmailMessages(locale)[template];
  return {
    classification: "generic",
    from: configuredFrom,
    recipient: record.recipient,
    template,
    locale,
    subject,
    text,
    deliveryToken: record.deliveryToken,
  };
}

async function resolveNotification(jobId: string, env: NotificationEnv): Promise<GenericNotification | null> {
  const payload = { schemaVersion: 1 as const, jobId };
  const secret = await readInternalServiceSecret(env.INTERNAL_NOTIFICATION_HMAC_SECRET);
  const authHeaders = await createInternalServiceAuthHeaders({
    service: "notifications",
    pathname: "/api/internal/notifications/resolve",
    payload,
    secret,
  });
  const response = await env.NOTIFICATION_RESOLVER.fetch(new Request(
    "https://azylgo.internal/api/internal/notifications/resolve",
    {
      method: "POST",
      headers: { "cache-control": "no-store", "content-type": "application/json; charset=utf-8", ...authHeaders },
      body: JSON.stringify(payload),
    },
  ));
  if (response.status === 204) {
    await cancelResponseBody(response);
    return null;
  }
  if (!response.ok || !response.body) {
    await cancelResponseBody(response);
    throw new Error("RESOLVER_UNAVAILABLE");
  }
  const body = await readBoundedJson(new Request("https://resolver.internal/result", {
    method: "POST",
    headers: { "content-type": response.headers.get("content-type") ?? "" },
    body: response.body,
  }), 8_192);
  return parseGenericNotification(body, env.NOTIFICATION_FROM);
}

async function completeNotification(
  jobId: string,
  deliveryToken: string,
  outcome: "sent" | "failed",
  env: NotificationEnv,
) {
  const payload = { schemaVersion: 1 as const, jobId, deliveryToken, outcome };
  const secret = await readInternalServiceSecret(env.INTERNAL_NOTIFICATION_HMAC_SECRET);
  const authHeaders = await createInternalServiceAuthHeaders({
    service: "notifications",
    pathname: "/api/internal/notifications/complete",
    payload,
    secret,
  });
  const response = await env.NOTIFICATION_RESOLVER.fetch(new Request(
    "https://azylgo.internal/api/internal/notifications/complete",
    {
      method: "POST",
      headers: { "cache-control": "no-store", "content-type": "application/json; charset=utf-8", ...authHeaders },
      body: JSON.stringify(payload),
    },
  ));
  const accepted = response.status === 204;
  await cancelResponseBody(response);
  if (!accepted) throw new Error("DELIVERY_RECEIPT_UNAVAILABLE");
}

export default {
  async fetch(): Promise<Response> {
    return new Response(null, { status: 404, headers: { "cache-control": "private, no-store" } });
  },
  async queue(batch: MessageBatch<unknown>, env: NotificationEnv): Promise<void> {
    for (const message of batch.messages) {
      let payload: ReturnType<typeof parseOpaqueJobMessage> | null = null;
      let notification: GenericNotification | null = null;
      try {
        payload = parseOpaqueJobMessage(message.body);
        notification = await resolveNotification(payload.jobId, env);
        if (!notification) {
          message.ack();
          continue;
        }
        await env.NOTIFY_EMAIL.send({
          from: notification.from,
          to: notification.recipient,
          subject: notification.subject,
          text: notification.text,
        });
        await completeNotification(payload.jobId, notification.deliveryToken, "sent", env);
        message.ack();
        recordSafeTelemetry(env.NOTIFICATIONS_METRICS, {
          service: "notifications", event: "delivery", result: "ok",
        });
      } catch (error) {
        if (payload && notification) {
          try {
            await completeNotification(payload.jobId, notification.deliveryToken, "failed", env);
          } catch {
            // The opaque queue retry is the recovery path when the receipt endpoint is unavailable.
          }
        }
        if (error instanceof Error && error.message === "INVALID_REQUEST") {
          message.ack();
          recordSafeTelemetry(env.NOTIFICATIONS_METRICS, {
            service: "notifications", event: "delivery", result: "rejected", errorCode: "invalid_request",
          });
        } else {
          message.retry({ delaySeconds: 60 });
          recordSafeTelemetry(env.NOTIFICATIONS_METRICS, {
            service: "notifications", event: "delivery", result: "retry", errorCode: "dependency",
          });
        }
      }
    }
  },
} satisfies ExportedHandler<NotificationEnv, unknown>;
