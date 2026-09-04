import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { AZYLGO_LOCALE_VALUES } from "../lib/azylgo-locale.ts";
import {
  NOTIFICATION_TEMPLATE_KEYS,
  notificationEmailCatalogRegistry,
  notificationEmailMessages,
} from "../shared/i18n/notification-email.ts";
import { verifyTranslations } from "../scripts/verify-translations.mjs";

test("generic notification e-mail copy covers every product locale without hidden English packs", () => {
  assert.deepEqual(
    Object.keys(notificationEmailCatalogRegistry).sort(),
    [...AZYLGO_LOCALE_VALUES].sort(),
  );
  const english = notificationEmailCatalogRegistry.en;
  for (const locale of AZYLGO_LOCALE_VALUES) {
    const catalog = notificationEmailCatalogRegistry[locale];
    assert.deepEqual(Object.keys(catalog).sort(), [...NOTIFICATION_TEMPLATE_KEYS].sort(), locale);
    for (const template of NOTIFICATION_TEMPLATE_KEYS) {
      assert.deepEqual(Object.keys(catalog[template]).sort(), ["subject", "text"], `${locale}.${template}`);
      assert.ok(catalog[template].subject.trim().length > 4, `${locale}.${template}.subject`);
      assert.ok(catalog[template].text.trim().length > 12, `${locale}.${template}.text`);
      if (locale !== "en") {
        assert.notEqual(catalog[template].subject, english[template].subject, `${locale}.${template}.subject`);
        assert.notEqual(catalog[template].text, english[template].text, `${locale}.${template}.text`);
      }
    }
  }
  assert.equal(notificationEmailMessages("unknown").case_update, english.case_update);
  assert.equal(notificationEmailMessages("uk-UA").case_update, notificationEmailCatalogRegistry.uk.case_update);
});

test("notification delivery accepts registry locales and never accepts arbitrary subject or body copy", async () => {
  const source = await readFile(new URL("../worker/notifications-entry.ts", import.meta.url), "utf8");
  assert.match(source, /notificationEmailMessages\(locale\)\[template\]/);
  assert.match(source, /resolveAzylGoLocale\(record\.locale\)/);
  assert.match(source, /isNotificationTemplateKey\(record\.template\)/);
  assert.doesNotMatch(source, /record\.(?:subject|text)/);
  assert.doesNotMatch(source, /locale:\s*"pl"\s*\|\s*"en"/);
  assert.equal(verifyTranslations().catalogs >= 21, true);
});
