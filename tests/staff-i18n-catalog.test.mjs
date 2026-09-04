import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { AZYLGO_LOCALE_VALUES } from "../lib/azylgo-locale.ts";
import {
  STAFF_ROUTE_KEYS,
  staffCatalogRegistry,
  staffMessages,
} from "../staff/i18n/staff.ts";
import {
  staffAdminActionCatalogRegistry,
  staffAdminActionMessages,
} from "../staff/i18n/admin-actions.ts";
import {
  governanceActionCatalogRegistry,
  governanceActionMessages,
} from "../staff/i18n/governance-actions.ts";
import {
  assignmentActionCatalogRegistry,
  assignmentActionMessages,
} from "../staff/i18n/assignment-actions.ts";
import {
  verifyAssignmentActionCatalogRegistry,
  verifyGovernanceActionCatalogRegistry,
  verifyStaffAdminActionCatalogRegistry,
  verifyStaffCatalogRegistry,
} from "../scripts/verify-translations.mjs";

function leaves(value, prefix = "", result = new Map()) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) leaves(child, prefix ? `${prefix}.${key}` : key, result);
  } else {
    result.set(prefix, value);
  }
  return result;
}

const clone = () => structuredClone(staffCatalogRegistry);

test("staff catalog is complete for all 13 product locales and every staff route", () => {
  assert.deepEqual(Object.keys(staffCatalogRegistry).sort(), [...AZYLGO_LOCALE_VALUES].sort());
  const englishKeys = [...leaves(staffCatalogRegistry.en).keys()].sort();
  for (const locale of AZYLGO_LOCALE_VALUES) {
    const pack = staffCatalogRegistry[locale];
    assert.deepEqual([...leaves(pack).keys()].sort(), englishKeys, locale);
    assert.deepEqual(Object.keys(pack.routes).sort(), [...STAFF_ROUTE_KEYS].sort(), locale);
    for (const value of leaves(pack).values()) {
      assert.equal(typeof value, "string");
      assert.notEqual(value.trim(), "");
    }
  }
  assert.equal(staffMessages("unknown-locale").meta.title, staffCatalogRegistry.en.meta.title);
  assert.deepEqual(verifyStaffCatalogRegistry(), { locales: 13, fallback: "en" });
});

test("staff translation gate fails closed on missing, extra, placeholder and copied-English text", () => {
  const missing = clone();
  delete missing.ru.shell.identityLoading;
  assert.throws(() => verifyStaffCatalogRegistry(missing), /missing key shell\.identityLoading/);

  const extra = clone();
  extra.ru.shell.unexpected = "Лишний ключ";
  assert.throws(() => verifyStaffCatalogRegistry(extra), /extra key shell\.unexpected/);

  const placeholder = clone();
  placeholder.uk.routes.overview.lead = placeholder.uk.routes.overview.lead.replace("Огляд операцій", "");
  placeholder.en.routes.overview.lead = `${placeholder.en.routes.overview.lead} {resource}`;
  assert.throws(() => verifyStaffCatalogRegistry(placeholder), /placeholders differ/);

  const copied = clone();
  copied.pl.shell.identityLoading = copied.en.shell.identityLoading;
  assert.throws(() => verifyStaffCatalogRegistry(copied), /untranslated English text/);
});

test("staff administrative actions are complete translations with English only as unknown-locale fallback", () => {
  assert.deepEqual(Object.keys(staffAdminActionCatalogRegistry).sort(), [...AZYLGO_LOCALE_VALUES].sort());
  const englishKeys = [...leaves(staffAdminActionCatalogRegistry.en).keys()].sort();
  for (const locale of AZYLGO_LOCALE_VALUES) {
    assert.deepEqual([...leaves(staffAdminActionCatalogRegistry[locale]).keys()].sort(), englishKeys, locale);
  }
  assert.equal(
    staffAdminActionMessages("unknown-locale").recordVerification,
    staffAdminActionCatalogRegistry.en.recordVerification,
  );
  assert.deepEqual(verifyStaffAdminActionCatalogRegistry(), { locales: 13, fallback: "en" });

  const missing = structuredClone(staffAdminActionCatalogRegistry);
  delete missing.ru.retryExecution;
  assert.throws(() => verifyStaffAdminActionCatalogRegistry(missing), /missing key retryExecution/);

  const copied = structuredClone(staffAdminActionCatalogRegistry);
  copied.pl.recordVerification = copied.en.recordVerification;
  assert.throws(() => verifyStaffAdminActionCatalogRegistry(copied), /untranslated English text/);
});

test("AI governance creation and evaluation copy is complete for every product locale", () => {
  assert.deepEqual(Object.keys(governanceActionCatalogRegistry).sort(), [...AZYLGO_LOCALE_VALUES].sort());
  const englishKeys = [...leaves(governanceActionCatalogRegistry.en).keys()].sort();
  for (const locale of AZYLGO_LOCALE_VALUES) {
    assert.deepEqual([...leaves(governanceActionCatalogRegistry[locale]).keys()].sort(), englishKeys, locale);
  }
  assert.equal(
    governanceActionMessages("unknown-locale").recordEvaluation,
    governanceActionCatalogRegistry.en.recordEvaluation,
  );
  assert.deepEqual(verifyGovernanceActionCatalogRegistry(), { locales: 13, fallback: "en" });

  const copied = structuredClone(governanceActionCatalogRegistry);
  copied.pl.recordEvaluation = copied.en.recordEvaluation;
  assert.throws(() => verifyGovernanceActionCatalogRegistry(copied), /untranslated English text/);
});

test("queue assignment copy is complete for every product locale", () => {
  assert.deepEqual(Object.keys(assignmentActionCatalogRegistry).sort(), [...AZYLGO_LOCALE_VALUES].sort());
  const englishKeys = [...leaves(assignmentActionCatalogRegistry.en).keys()].sort();
  for (const locale of AZYLGO_LOCALE_VALUES) {
    assert.deepEqual([...leaves(assignmentActionCatalogRegistry[locale]).keys()].sort(), englishKeys, locale);
  }
  assert.equal(assignmentActionMessages("unknown-locale").assign, assignmentActionCatalogRegistry.en.assign);
  assert.deepEqual(verifyAssignmentActionCatalogRegistry(), { locales: 13, fallback: "en" });
});

test("staff UI copy is catalog-driven without hidden English inheritance", async () => {
  const [schema, catalog, screen, shell, actions, governance, assignments] = await Promise.all([
    readFile(new URL("../staff/i18n/staff-schema.ts", import.meta.url), "utf8"),
    readFile(new URL("../staff/i18n/staff.ts", import.meta.url), "utf8"),
    readFile(new URL("../staff/components/StaffScreen.tsx", import.meta.url), "utf8"),
    readFile(new URL("../staff/components/StaffShell.tsx", import.meta.url), "utf8"),
    readFile(new URL("../staff/components/StaffActions.tsx", import.meta.url), "utf8"),
    readFile(new URL("../staff/components/GovernanceReleaseOperations.tsx", import.meta.url), "utf8"),
    readFile(new URL("../staff/components/AssignmentOperations.tsx", import.meta.url), "utf8"),
  ]);
  assert.doesNotMatch(schema, /\.\.\.english|Partial<StaffMessages/);
  assert.doesNotMatch(catalog, /\.\.\.english|Partial<StaffMessages/);
  assert.match(screen, /staffMessages\(locale\)/);
  assert.match(shell, /staffMessages\(locale\)/);
  assert.match(actions, /staffAdminActionMessages\(locale\)/);
  assert.match(governance, /governanceActionMessages\(locale\)/);
  assert.match(assignments, /assignmentActionMessages\(locale\)/);
  assert.doesNotMatch(screen, /staffMessages\("en"\)/);
  assert.doesNotMatch(shell, /staffMessages\("en"\)/);
  assert.doesNotMatch(actions, /staffAdminActionMessages\("en"\)/);
  assert.doesNotMatch(governance, /governanceActionMessages\("en"\)/);
  assert.doesNotMatch(assignments, /assignmentActionMessages\("en"\)/);
});
