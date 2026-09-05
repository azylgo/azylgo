import { accountChromeR1Messages } from "../app/content/account-chrome-r1.ts";
import {
  accountHomeR2LocaleRegistry,
  postOnboardingHierarchyLocaleRegistry,
} from "../app/content/account-home-r2.ts";
import { accountModeOnboardingLocaleRegistry } from "../app/content/account-mode-onboarding-v1.ts";
import { accountLoadingR1LocaleRegistry } from "../app/content/account-loading-r1.ts";
import { accountStatusR1LocaleRegistry } from "../app/content/account-status-r1.ts";
import {
  unverifiedAccountDeletionMessages,
  verifiedAccountDeletionMessages,
} from "../app/content/account-deletion-r1.ts";
import { authR1LocaleRegistry } from "../app/content/auth-r1.ts";
import { capabilityLanguageBoundaryLocaleRegistry } from "../app/content/capability-language-boundary.ts";
import { detentionUrgentLocaleRegistry } from "../app/content/detention-urgent-r1.ts";
import { intakeDocumentsR1LocaleRegistry } from "../app/content/intake-documents-r1.ts";
import { intakeR1SituationLocaleRegistry } from "../app/content/intake-r1-situation.ts";
import { intakeR1LocaleRegistry } from "../app/content/intake-r1.ts";
import { landingR4LocaleRegistry } from "../app/content/landing-r4.ts";
import { legalAssuranceLocaleRegistry } from "../app/content/legal-assurance.ts";
import { privacyPolicyShellLocaleRegistry } from "../app/content/privacy-policy.ts";
import { selfAccountActionsR1LocaleRegistry } from "../app/content/self-account-actions-r1.ts";
import { tztcPhotoCaptureR1LocaleRegistry } from "../app/content/tztc-photo-capture-r1.ts";
import {
  CABINET_UNTRANSLATED_ENGLISH_WHITELIST,
  cabinetCatalogRegistry,
} from "../shared/i18n/cabinet.ts";
import {
  STAFF_UNTRANSLATED_ENGLISH_WHITELIST,
  staffCatalogRegistry,
} from "../staff/i18n/staff.ts";
import {
  NOTIFICATION_EMAIL_UNTRANSLATED_ENGLISH_WHITELIST,
  notificationEmailCatalogRegistry,
} from "../shared/i18n/notification-email.ts";
import {
  STAFF_ADMIN_ACTIONS_UNTRANSLATED_ENGLISH_WHITELIST,
  staffAdminActionCatalogRegistry,
} from "../staff/i18n/admin-actions.ts";
import {
  GOVERNANCE_ACTIONS_UNTRANSLATED_ENGLISH_WHITELIST,
  governanceActionCatalogRegistry,
} from "../staff/i18n/governance-actions.ts";
import {
  ASSIGNMENT_ACTIONS_UNTRANSLATED_ENGLISH_WHITELIST,
  assignmentActionCatalogRegistry,
} from "../staff/i18n/assignment-actions.ts";
import {
  AZYLGO_FALLBACK_LOCALE,
  AZYLGO_LOCALE_VALUES,
} from "../lib/azylgo-locale.ts";
import { AZYLGO_CAPABILITY_LOCALES } from "../lib/i18n-capabilities.ts";
import { supportCatalogRegistry } from "../shared/i18n/support.ts";
import { documentPackageCatalogRegistry } from "../shared/i18n/document-package.ts";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const catalogs = Object.freeze([
  ["support", supportCatalogRegistry],
  ["document-package", documentPackageCatalogRegistry],
  ["cabinet", cabinetCatalogRegistry, new Set(CABINET_UNTRANSLATED_ENGLISH_WHITELIST)],
  ["staff", staffCatalogRegistry, new Set(STAFF_UNTRANSLATED_ENGLISH_WHITELIST)],
  [
    "staff.admin-actions",
    staffAdminActionCatalogRegistry,
    new Set(STAFF_ADMIN_ACTIONS_UNTRANSLATED_ENGLISH_WHITELIST),
  ],
  [
    "staff.governance-actions",
    governanceActionCatalogRegistry,
    new Set(GOVERNANCE_ACTIONS_UNTRANSLATED_ENGLISH_WHITELIST),
  ],
  [
    "staff.assignment-actions",
    assignmentActionCatalogRegistry,
    new Set(ASSIGNMENT_ACTIONS_UNTRANSLATED_ENGLISH_WHITELIST),
  ],
  [
    "notification.email",
    notificationEmailCatalogRegistry,
    new Set(NOTIFICATION_EMAIL_UNTRANSLATED_ENGLISH_WHITELIST),
  ],
  ["account.chrome", accountChromeR1Messages],
  ["account.deletion.unverified", unverifiedAccountDeletionMessages],
  ["account.deletion.verified", verifiedAccountDeletionMessages],
  ["account.home", accountHomeR2LocaleRegistry],
  ["account.hierarchy", postOnboardingHierarchyLocaleRegistry],
  ["account.loading", accountLoadingR1LocaleRegistry],
  ["account.mode", accountModeOnboardingLocaleRegistry],
  ["account.self-actions", selfAccountActionsR1LocaleRegistry],
  ["account.status", accountStatusR1LocaleRegistry],
  ["auth", authR1LocaleRegistry],
  ["capability.language-boundary", capabilityLanguageBoundaryLocaleRegistry],
  ["detention.urgent", detentionUrgentLocaleRegistry],
  ["intake.documents", intakeDocumentsR1LocaleRegistry],
  ["intake.situation", intakeR1SituationLocaleRegistry],
  ["intake", intakeR1LocaleRegistry],
  ["landing", landingR4LocaleRegistry],
  ["legal-assurance", legalAssuranceLocaleRegistry],
  ["privacy-policy.shell", privacyPolicyShellLocaleRegistry],
  ["tztc.photo-capture", tztcPhotoCaptureR1LocaleRegistry],
]);

const nonTranslatableLeafNames = new Set([
  "code", "href", "htmlLang", "id", "method", "shortLabel", "type", "url", "value",
]);
const sharedProductLiterals = new Set([
  "AzylGo", "e-mail", "E-mail", "Google", "PDF", "TZTC", "PL", "EN",
]);

function invariant(condition, message, errors) {
  if (!condition) errors.push(message);
}

function leaves(value, prefix = "", result = new Map()) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => leaves(item, `${prefix}[${index}]`, result));
    return result;
  }
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      leaves(child, prefix ? `${prefix}.${key}` : key, result);
    }
    return result;
  }
  result.set(prefix, value);
  return result;
}

function placeholders(value) {
  if (typeof value !== "string") return [];
  return [...value.matchAll(/\{([A-Za-z0-9_]+)\}/g)]
    .map((match) => match[1])
    .sort();
}

function leafName(path) {
  return path.replace(/\[\d+\]/g, "").split(".").at(-1);
}

function mayRemainIdentical(path, value, explicitWhitelist) {
  if (explicitWhitelist) return explicitWhitelist.has(path);
  if (nonTranslatableLeafNames.has(leafName(path))) return true;
  if (typeof value !== "string") return true;
  if (!/\p{L}/u.test(value)) return true;
  if (sharedProductLiterals.has(value.trim())) return true;
  if (/^(?:https?:\/\/|\/|[A-Z0-9_.:+/-]{2,})$/.test(value.trim())) return true;
  return false;
}

function collectCatalogErrors(catalogName, registry, errors, explicitWhitelist) {
  const expectedLocales = [...AZYLGO_LOCALE_VALUES].sort();
  const actualLocales = Object.keys(registry).sort();
  invariant(
    JSON.stringify(actualLocales) === JSON.stringify(expectedLocales),
    `${catalogName}: expected exactly ${expectedLocales.join(", ")}; received ${actualLocales.join(", ")}.`,
    errors,
  );

  const fallback = registry[AZYLGO_FALLBACK_LOCALE];
  invariant(Boolean(fallback), `${catalogName}: missing English fallback pack.`, errors);
  if (!fallback) return;
  const fallbackLeaves = leaves(fallback);

  for (const locale of AZYLGO_LOCALE_VALUES) {
    const pack = registry[locale];
    invariant(Boolean(pack), `${catalogName}.${locale}: locale pack is missing.`, errors);
    if (!pack) continue;
    const candidateLeaves = leaves(pack);

    for (const [path, fallbackValue] of fallbackLeaves) {
      invariant(
        candidateLeaves.has(path),
        `${catalogName}.${locale}: missing key ${path}.`,
        errors,
      );
      if (!candidateLeaves.has(path)) continue;
      const candidateValue = candidateLeaves.get(path);
      invariant(
        typeof candidateValue === typeof fallbackValue,
        `${catalogName}.${locale}.${path}: expected ${typeof fallbackValue}, received ${typeof candidateValue}.`,
        errors,
      );
      if (typeof candidateValue !== "string" || typeof fallbackValue !== "string") continue;
      invariant(
        candidateValue.trim().length > 0,
        `${catalogName}.${locale}.${path}: translation is empty.`,
        errors,
      );
      invariant(
        JSON.stringify(placeholders(candidateValue)) === JSON.stringify(placeholders(fallbackValue)),
        `${catalogName}.${locale}.${path}: placeholders differ from English.`,
        errors,
      );
      if (locale !== AZYLGO_FALLBACK_LOCALE && candidateValue === fallbackValue) {
        invariant(
          mayRemainIdentical(path, candidateValue, explicitWhitelist),
          `${catalogName}.${locale}.${path}: untranslated English text (${JSON.stringify(candidateValue)}).`,
          errors,
        );
      }
    }

    for (const path of candidateLeaves.keys()) {
      invariant(
        fallbackLeaves.has(path),
        `${catalogName}.${locale}: extra key ${path}; add it to English first or remove it.`,
        errors,
      );
    }
  }
}

export function verifyCabinetCatalogRegistry(registry = cabinetCatalogRegistry) {
  const errors = [];
  collectCatalogErrors(
    "cabinet",
    registry,
    errors,
    new Set(CABINET_UNTRANSLATED_ENGLISH_WHITELIST),
  );
  if (errors.length > 0) {
    throw new Error(`Cabinet translation gate failed (${errors.length}):\n- ${errors.join("\n- ")}`);
  }
  return Object.freeze({ locales: AZYLGO_LOCALE_VALUES.length, fallback: AZYLGO_FALLBACK_LOCALE });
}

export function verifyStaffCatalogRegistry(registry = staffCatalogRegistry) {
  const errors = [];
  collectCatalogErrors(
    "staff",
    registry,
    errors,
    new Set(STAFF_UNTRANSLATED_ENGLISH_WHITELIST),
  );
  if (errors.length > 0) {
    throw new Error(`Staff translation gate failed (${errors.length}):\n- ${errors.join("\n- ")}`);
  }
  return Object.freeze({ locales: AZYLGO_LOCALE_VALUES.length, fallback: AZYLGO_FALLBACK_LOCALE });
}

export function verifyStaffAdminActionCatalogRegistry(registry = staffAdminActionCatalogRegistry) {
  const errors = [];
  collectCatalogErrors(
    "staff.admin-actions",
    registry,
    errors,
    new Set(STAFF_ADMIN_ACTIONS_UNTRANSLATED_ENGLISH_WHITELIST),
  );
  if (errors.length > 0) {
    throw new Error(`Staff admin-action translation gate failed (${errors.length}):\n- ${errors.join("\n- ")}`);
  }
  return Object.freeze({ locales: AZYLGO_LOCALE_VALUES.length, fallback: AZYLGO_FALLBACK_LOCALE });
}

export function verifyGovernanceActionCatalogRegistry(registry = governanceActionCatalogRegistry) {
  const errors = [];
  collectCatalogErrors(
    "staff.governance-actions",
    registry,
    errors,
    new Set(GOVERNANCE_ACTIONS_UNTRANSLATED_ENGLISH_WHITELIST),
  );
  if (errors.length > 0) {
    throw new Error(`Governance action translation gate failed (${errors.length}):\n- ${errors.join("\n- ")}`);
  }
  return Object.freeze({ locales: AZYLGO_LOCALE_VALUES.length, fallback: AZYLGO_FALLBACK_LOCALE });
}

export function verifyAssignmentActionCatalogRegistry(registry = assignmentActionCatalogRegistry) {
  const errors = [];
  collectCatalogErrors(
    "staff.assignment-actions",
    registry,
    errors,
    new Set(ASSIGNMENT_ACTIONS_UNTRANSLATED_ENGLISH_WHITELIST),
  );
  if (errors.length > 0) {
    throw new Error(`Assignment action translation gate failed (${errors.length}):\n- ${errors.join("\n- ")}`);
  }
  return Object.freeze({ locales: AZYLGO_LOCALE_VALUES.length, fallback: AZYLGO_FALLBACK_LOCALE });
}

function sameValues(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function verifyCapabilityManifests(errors) {
  const knownLocales = new Set(AZYLGO_LOCALE_VALUES);

  for (const [capability, manifest] of Object.entries(AZYLGO_CAPABILITY_LOCALES)) {
    invariant(
      Array.isArray(manifest) && manifest.length > 0,
      `capability.${capability}: locale manifest must be a non-empty array.`,
      errors,
    );
    if (!Array.isArray(manifest)) continue;

    const duplicates = [...new Set(
      manifest.filter((locale, index) => manifest.indexOf(locale) !== index),
    )];
    invariant(
      duplicates.length === 0,
      `capability.${capability}: duplicate locale(s): ${duplicates.join(", ")}.`,
      errors,
    );

    for (const locale of manifest) {
      invariant(
        knownLocales.has(locale),
        `capability.${capability}: unknown product locale ${JSON.stringify(locale)}.`,
        errors,
      );
    }
  }

  // Every capability here is either a fixed-language legal artifact or a
  // dormant pre-cabinet generation that never received a full translation
  // pack. The reachable applicant/professional/internal cabinet must not add
  // a new entry to hide an incomplete locale pack for a current route.
  const knownCapabilityManifests = {
    fixedPolishLegal: ["pl"],
    legacyWorkspace: ["pl"],
    lifeToLaw: ["pl", "en", "uk", "ru"],
  };
  invariant(
    sameValues(
      [...Object.keys(AZYLGO_CAPABILITY_LOCALES)].sort(),
      Object.keys(knownCapabilityManifests).sort(),
    ),
    `capability manifests may declare only ${Object.keys(knownCapabilityManifests).join(", ")}; a new entry must be reviewed here.`,
    errors,
  );
  for (const [capability, expectedLocales] of Object.entries(knownCapabilityManifests)) {
    if (!AZYLGO_CAPABILITY_LOCALES[capability]) continue;
    invariant(
      sameValues([...AZYLGO_CAPABILITY_LOCALES[capability]].sort(), [...expectedLocales].sort()),
      `capability.${capability}: locale manifest must be exactly ${JSON.stringify(expectedLocales)}.`,
      errors,
    );
  }
}

export function verifyTranslations() {
  const errors = [];

  invariant(
    AZYLGO_FALLBACK_LOCALE === "en",
    "The product fallback locale must be English.",
    errors,
  );

  verifyCapabilityManifests(errors);
  for (const [catalogName, registry, explicitWhitelist] of catalogs) {
    collectCatalogErrors(catalogName, registry, errors, explicitWhitelist);
  }

  if (errors.length > 0) {
    throw new Error(`Translation gate failed (${errors.length}):\n- ${errors.join("\n- ")}`);
  }
  return Object.freeze({
    fallback: AZYLGO_FALLBACK_LOCALE,
    locales: AZYLGO_LOCALE_VALUES.length,
    catalogs: catalogs.length,
  });
}

const invokedPath = process.argv[1]
  ? pathToFileURL(resolve(process.argv[1])).href
  : undefined;

if (import.meta.url === invokedPath) {
  try {
    const summary = verifyTranslations();
    console.log(`translations verified: ${JSON.stringify(summary)}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
