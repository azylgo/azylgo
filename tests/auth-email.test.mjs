import assert from "node:assert/strict";
import test from "node:test";

import { authR1Messages } from "../app/content/auth-r1.ts";
import {
  AUTH_EMAIL_FROM,
  AuthEmailDeliveryError,
  renderAuthEmail,
  sendAuthEmail,
  validateAuthEmailActionUrl,
} from "../lib/auth-email.ts";
import { AZYLGO_LOCALE_META, AZYLGO_LOCALE_VALUES } from "../lib/azylgo-locale.ts";

const productionActionUrl =
  "https://azylgo.pl/api/auth/verify-email?token=test-only&returnTo=%2Fonboarding";

test("auth e-mails render localized text and accessible inline-only HTML for all 13 locales", () => {
  assert.equal(AZYLGO_LOCALE_VALUES.length, 13);

  for (const locale of AZYLGO_LOCALE_VALUES) {
    const copy = authR1Messages(locale).email;
    const meta = AZYLGO_LOCALE_META[locale];

    for (const kind of ["verification", "reset"]) {
      const message = renderAuthEmail(kind, locale, productionActionUrl);
      const expectedSubject = kind === "verification"
        ? copy.verificationSubject
        : copy.resetSubject;
      const expectedAction = kind === "verification"
        ? copy.verificationAction
        : copy.resetAction;

      assert.equal(message.subject, expectedSubject, locale + "/" + kind + " subject");
      assert.equal(message.headers["Content-Language"], meta.htmlLang);
      assert.equal(message.headers["Auto-Submitted"], "auto-generated");
      assert.ok(message.text.includes(productionActionUrl), locale + "/" + kind + " text URL");
      assert.ok(message.text.includes(expectedAction), locale + "/" + kind + " text action");
      assert.ok(message.html.includes('lang="' + meta.htmlLang + '"'), locale + "/" + kind + " lang");
      assert.ok(message.html.includes('dir="' + meta.direction + '"'), locale + "/" + kind + " direction");
      assert.match(message.html, /role="article"/);
      assert.match(message.html, /<h1\b/);
      assert.match(message.html, /style="[^"]+"/);
      assert.doesNotMatch(message.html, /<(?:img|style|script|link|iframe|form)\b/i);
      assert.doesNotMatch(message.html, /\b(?:src|background)\s*=/i);
      assert.doesNotMatch(message.html, /url\s*\(|@import/i);
      assert.doesNotMatch(message.subject, /https?:|token=|@example/i);
    }
  }
});

test("auth e-mail HTML escapes the validated action URL", () => {
  const actionUrl = validateAuthEmailActionUrl(
    "https://azylgo.pl/api/auth/verify-email?token=test&returnTo=%3Cscript%3E%22%27&lang=pl",
  );
  const message = renderAuthEmail("verification", "pl", actionUrl);

  assert.match(message.html, /token=test&amp;returnTo=/);
  assert.doesNotMatch(message.html, /<script>|href="[^"]*\s+on\w+=/i);
  assert.match(message.text, /token=test&returnTo=/);
});

test("auth action URLs are restricted to the canonical production origin and same-origin local requests", () => {
  const productionValue = "https://azylgo.pl/api/auth/verify-email?token=test";
  assert.equal(validateAuthEmailActionUrl(productionValue), productionValue);

  const localRequest = new Request("http://localhost:3000/api/auth/sign-up/email");
  const localAction = "http://localhost:3000/api/auth/verify-email?token=test";
  assert.equal(validateAuthEmailActionUrl(localAction, localRequest), localAction);

  for (const value of [
    "",
    "relative/path",
    "http://azylgo.pl/api/auth/verify-email?token=test",
    "https://azylgo.pl:444/api/auth/verify-email?token=test",
    "https://azylgo.pl.evil.example/api/auth/verify-email?token=test",
    "https://evil.example/api/auth/verify-email?token=test",
    "https://app.azylgo.pl/api/auth/verify-email?token=test",
    "https://www.azylgo.pl/api/auth/verify-email?token=test",
    "https://admin.azylgo.pl/api/auth/verify-email?token=test",
    "https://user:password@azylgo.pl/api/auth/verify-email?token=test",
    "https://localhost:3000/api/auth/verify-email?token=test",
    "http://localhost:3000/api/auth/verify-email?token=test",
  ]) {
    assert.throws(
      () => validateAuthEmailActionUrl(value),
      (error) => error instanceof AuthEmailDeliveryError
        && error.code === "E_INVALID_ACTION_URL",
      value,
    );
  }

  assert.throws(
    () => validateAuthEmailActionUrl(
      "http://localhost:3001/api/auth/verify-email?token=test",
      localRequest,
    ),
    /AUTH_EMAIL_DELIVERY_FAILED/,
  );
  assert.throws(
    () => validateAuthEmailActionUrl("https://azylgo.pl/" + "a".repeat(4096)),
    /AUTH_EMAIL_DELIVERY_FAILED/,
  );
});

test("Cloudflare AUTH_EMAIL is awaited exactly once with a fixed sender and both bodies", async () => {
  let release;
  let settled = false;
  const calls = [];
  const delivery = new Promise((resolve) => {
    release = resolve;
  });
  const binding = {
    send(message) {
      calls.push(message);
      return delivery;
    },
  };

  const pending = sendAuthEmail({
    binding,
    kind: "verification",
    to: "person@example.org",
    url: productionActionUrl,
    locale: "en",
    request: new Request("https://azylgo.pl/rejestracja"),
  }).then(() => {
    settled = true;
  });

  await Promise.resolve();
  assert.equal(calls.length, 1);
  assert.equal(settled, false);
  assert.deepEqual(calls[0].from, AUTH_EMAIL_FROM);
  assert.equal(calls[0].from.email, "no-reply@auth.azylgo.pl");
  assert.equal(calls[0].to, "person@example.org");
  assert.ok(calls[0].text);
  assert.ok(calls[0].html);

  release({ messageId: "not-logged" });
  await pending;
  assert.equal(settled, true);
  assert.equal(calls.length, 1);
});

test("missing bindings and provider failures expose only sanitized E_* telemetry", async () => {
  const originalConsoleError = console.error;
  const logs = [];
  console.error = (...args) => logs.push(args);

  try {
    await assert.rejects(
      sendAuthEmail({
        kind: "reset",
        to: "person@example.org",
        url: productionActionUrl,
        locale: "en",
      }),
      (error) => error instanceof AuthEmailDeliveryError
        && error.code === "E_BINDING_MISSING",
    );
    assert.deepEqual(logs, [[
      "auth.email.delivery_failed",
      { kind: "reset", code: "E_BINDING_MISSING" },
    ]]);

    logs.length = 0;
    await assert.rejects(
      sendAuthEmail({
        binding: {
          async send() {
            throw Object.assign(
              new Error("person@example.org token=private messageId=private"),
              { code: "E_DELIVERY_FAILED", messageId: "private" },
            );
          },
        },
        kind: "verification",
        to: "person@example.org",
        url: productionActionUrl,
        locale: "en",
      }),
      (error) => error instanceof AuthEmailDeliveryError
        && error.code === "E_DELIVERY_FAILED",
    );
    assert.deepEqual(logs, [[
      "auth.email.delivery_failed",
      { kind: "verification", code: "E_DELIVERY_FAILED" },
    ]]);
    assert.doesNotMatch(JSON.stringify(logs), /person@example|token=|messageId|private/i);
  } finally {
    console.error = originalConsoleError;
  }
});
