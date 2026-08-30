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
import { navigatorLocaleRegistry } from "../app/content/index.ts";
import { intakeDocumentsR1LocaleRegistry } from "../app/content/intake-documents-r1.ts";
import { intakeR1SituationLocaleRegistry } from "../app/content/intake-r1-situation.ts";
import { intakeR1LocaleRegistry } from "../app/content/intake-r1.ts";
import { landingR4LocaleRegistry } from "../app/content/landing-r4.ts";
import { lifeToLawR1LocaleRegistry } from "../app/content/life-to-law-r1.ts";
import {
  LIFE_TO_LAW_LOCALES,
  lifeToLawBoundaryLocaleRegistry,
} from "../app/content/life-to-law-language-boundary.ts";
import { selfAccountActionsR1LocaleRegistry } from "../app/content/self-account-actions-r1.ts";
import { tztcPhotoCaptureR1LocaleRegistry } from "../app/content/tztc-photo-capture-r1.ts";
import {
  AZYLGO_FALLBACK_LOCALE,
  AZYLGO_LOCALE_VALUES,
} from "../lib/azylgo-locale.ts";
import { AZYLGO_CAPABILITY_LOCALES } from "../lib/i18n-capabilities.ts";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const catalogs = Object.freeze([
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
  ["life-to-law.boundary", lifeToLawBoundaryLocaleRegistry],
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

function mayRemainIdentical(path, value) {
  if (nonTranslatableLeafNames.has(leafName(path))) return true;
  if (typeof value !== "string") return true;
  if (!/\p{L}/u.test(value)) return true;
  if (sharedProductLiterals.has(value.trim())) return true;
  if (/^(?:https?:\/\/|\/|[A-Z0-9_.:+/-]{2,})$/.test(value.trim())) return true;
  return false;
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

  invariant(
    sameValues([...LIFE_TO_LAW_LOCALES], [...AZYLGO_CAPABILITY_LOCALES.lifeToLaw]),
    "life-to-law.boundary: exported locale list differs from the lifeToLaw capability manifest.",
    errors,
  );
}

function verifyNavigatorMetadata(locale, entry, errors) {
  invariant(
    Boolean(entry) && typeof entry === "object" && !Array.isArray(entry),
    `navigator.${locale}: registry entry is missing or invalid.`,
    errors,
  );
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;

  for (const field of ["label", "shortLabel"]) {
    invariant(
      typeof entry[field] === "string" && entry[field].trim().length > 0,
      `navigator.${locale}.${field}: expected a non-empty string.`,
      errors,
    );
  }
  invariant(
    entry.direction === "ltr" || entry.direction === "rtl",
    `navigator.${locale}.direction: expected "ltr" or "rtl".`,
    errors,
  );
  invariant(
    typeof entry.htmlLang === "string"
      && /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(entry.htmlLang),
    `navigator.${locale}.htmlLang: expected a valid non-empty language tag.`,
    errors,
  );
  invariant(
    Boolean(entry.messages) && typeof entry.messages === "object" && !Array.isArray(entry.messages),
    `navigator.${locale}.messages: expected a message object.`,
    errors,
  );
  return Boolean(entry.messages) && typeof entry.messages === "object" && !Array.isArray(entry.messages);
}

function verifyNavigatorCapability(errors) {
  const declaredLocales = [...AZYLGO_CAPABILITY_LOCALES.navigator];
  invariant(
    declaredLocales[0] === "pl",
    "navigator: the first declared locale and canonical schema must be pl.",
    errors,
  );

  const expectedLocales = [...declaredLocales].sort();
  const actualLocales = Object.keys(navigatorLocaleRegistry).sort();
  invariant(
    sameValues(actualLocales, expectedLocales),
    `navigator: expected exactly ${expectedLocales.join(", ")}; received ${actualLocales.join(", ")}.`,
    errors,
  );

  for (const locale of declaredLocales) {
    verifyNavigatorMetadata(locale, navigatorLocaleRegistry[locale], errors);
  }

  const canonicalLocale = declaredLocales[0];
  const canonicalEntry = navigatorLocaleRegistry[canonicalLocale];
  if (!canonicalEntry || !verifyNavigatorMetadata(canonicalLocale, canonicalEntry, [])) return;
  const canonicalLeaves = leaves(canonicalEntry.messages);

  for (const locale of declaredLocales) {
    const entry = navigatorLocaleRegistry[locale];
    if (!entry || !entry.messages || typeof entry.messages !== "object" || Array.isArray(entry.messages)) continue;
    const candidateLeaves = leaves(entry.messages);

    for (const [path, canonicalValue] of canonicalLeaves) {
      invariant(
        candidateLeaves.has(path),
        `navigator.${locale}.messages: missing key ${path}.`,
        errors,
      );
      if (!candidateLeaves.has(path)) continue;
      const candidateValue = candidateLeaves.get(path);
      invariant(
        typeof candidateValue === typeof canonicalValue,
        `navigator.${locale}.messages.${path}: expected ${typeof canonicalValue}, received ${typeof candidateValue}.`,
        errors,
      );
      if (typeof candidateValue !== "string" || typeof canonicalValue !== "string") continue;
      invariant(
        candidateValue.trim().length > 0,
        `navigator.${locale}.messages.${path}: translation is empty.`,
        errors,
      );
      invariant(
        sameValues(placeholders(candidateValue), placeholders(canonicalValue)),
        `navigator.${locale}.messages.${path}: placeholders differ from ${canonicalLocale}.`,
        errors,
      );
    }

    for (const path of candidateLeaves.keys()) {
      invariant(
        canonicalLeaves.has(path),
        `navigator.${locale}.messages: extra key ${path}; add it to ${canonicalLocale} first or remove it.`,
        errors,
      );
    }
  }
}

function verifyLifeToLawCapability(errors) {
  const declaredLocales = [...AZYLGO_CAPABILITY_LOCALES.lifeToLaw];
  invariant(
    declaredLocales[0] === "pl",
    "life-to-law: the first declared locale and canonical schema must be pl.",
    errors,
  );
  invariant(
    declaredLocales.includes(AZYLGO_FALLBACK_LOCALE),
    `life-to-law: capability manifest must include the ${AZYLGO_FALLBACK_LOCALE} fallback locale.`,
    errors,
  );

  const expectedLocales = [...declaredLocales].sort();
  const actualLocales = Object.keys(lifeToLawR1LocaleRegistry).sort();
  invariant(
    sameValues(actualLocales, expectedLocales),
    `life-to-law: expected exactly ${expectedLocales.join(", ")}; received ${actualLocales.join(", ")}.`,
    errors,
  );
  invariant(
    Boolean(lifeToLawR1LocaleRegistry[AZYLGO_FALLBACK_LOCALE]),
    "life-to-law: missing English fallback pack.",
    errors,
  );

  const canonicalLocale = declaredLocales[0];
  const canonicalPack = lifeToLawR1LocaleRegistry[canonicalLocale];
  invariant(Boolean(canonicalPack), `life-to-law: missing canonical ${canonicalLocale} pack.`, errors);
  if (!canonicalPack) return;
  const canonicalLeaves = leaves(canonicalPack);

  for (const locale of declaredLocales) {
    const pack = lifeToLawR1LocaleRegistry[locale];
    invariant(Boolean(pack), `life-to-law.${locale}: locale pack is missing.`, errors);
    if (!pack) continue;
    const candidateLeaves = leaves(pack);

    for (const [path, canonicalValue] of canonicalLeaves) {
      invariant(
        candidateLeaves.has(path),
        `life-to-law.${locale}: missing key ${path}.`,
        errors,
      );
      if (!candidateLeaves.has(path)) continue;
      const candidateValue = candidateLeaves.get(path);
      invariant(
        typeof candidateValue === typeof canonicalValue,
        `life-to-law.${locale}.${path}: expected ${typeof canonicalValue}, received ${typeof candidateValue}.`,
        errors,
      );
      if (typeof candidateValue !== "string" || typeof canonicalValue !== "string") continue;
      invariant(
        candidateValue.trim().length > 0,
        `life-to-law.${locale}.${path}: translation is empty.`,
        errors,
      );
      invariant(
        sameValues(placeholders(candidateValue), placeholders(canonicalValue)),
        `life-to-law.${locale}.${path}: placeholders differ from ${canonicalLocale}.`,
        errors,
      );
    }

    for (const path of candidateLeaves.keys()) {
      invariant(
        canonicalLeaves.has(path),
        `life-to-law.${locale}: extra key ${path}; add it to ${canonicalLocale} first or remove it.`,
        errors,
      );
    }
  }
}

export function verifyTranslations() {
  const errors = [];
  const expectedLocales = [...AZYLGO_LOCALE_VALUES].sort();

  invariant(
    AZYLGO_FALLBACK_LOCALE === "en",
    "The product fallback locale must be English.",
    errors,
  );

  verifyCapabilityManifests(errors);
  verifyNavigatorCapability(errors);
  verifyLifeToLawCapability(errors);

  for (const [catalogName, registry] of catalogs) {
    const actualLocales = Object.keys(registry).sort();
    invariant(
      JSON.stringify(actualLocales) === JSON.stringify(expectedLocales),
      `${catalogName}: expected exactly ${expectedLocales.join(", ")}; received ${actualLocales.join(", ")}.`,
      errors,
    );

    const fallback = registry[AZYLGO_FALLBACK_LOCALE];
    invariant(Boolean(fallback), `${catalogName}: missing English fallback pack.`, errors);
    if (!fallback) continue;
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
            mayRemainIdentical(path, candidateValue),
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
