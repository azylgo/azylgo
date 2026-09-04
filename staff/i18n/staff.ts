import type { AzylGoLocale } from "../../lib/azylgo-locale";
import { staffLocalizedCatalogs } from "./staff-locales";
import { buildStaffMessages, type StaffLocaleSeed, type StaffMessages } from "./staff-schema";

export type { StaffMessages, StaffRouteCopy, StaffRouteKey } from "./staff-schema";
export { STAFF_ROUTE_KEYS } from "./staff-schema";

const englishSeed: StaffLocaleSeed = {
  meta: {
    title: "AzylGo staff console",
    description: "Access-protected operations, review and governance workspace.",
  },
  shell: {
    workspace: "Staff console",
    accessBoundary: "Protected by Cloudflare Access and application capabilities",
    navigation: "Staff navigation",
    openMenu: "Open staff navigation",
    languageLabel: "Interface language",
    skipLink: "Skip to staff content",
    identityLoading: "Checking staff access",
    identityLoadingBody: "We are verifying the active staff identity and its current capabilities.",
    identityBlocked: "Staff access is not available",
    identityBlockedBody: "Cloudflare Access may be valid, but no active application staff identity is authorized. No dossier data was loaded.",
    identityError: "Staff access could not be checked",
    identityErrorBody: "No operational data was loaded. Check the connection and try again.",
    noAuthorizedSections: "No operational section is assigned",
    noAuthorizedSectionsBody: "This staff identity has no active application capabilities. Ask an authorized administrator to review the capability assignment.",
  },
  fields: {
    id: "ID",
    database: "Database",
    processing: "Processing jobs",
    reviews: "Review items",
    incidents: "Open incidents",
    stage: "Stage",
    oldest: "Oldest item",
    capabilities: "Capabilities",
    qualifications: "Qualifications",
    members: "Active members",
    jurisdiction: "Jurisdiction",
    kind: "Kind",
    requiredReviewLevel: "Required review level",
    priority: "Priority",
    authority: "Authority basis",
    revision: "Revision",
    action: "Action",
    outcome: "Outcome",
    actor: "Actor",
    target: "Target",
    purpose: "Purpose",
    created: "Created",
  },
  sections: {
    processingQueue: "Processing queue",
    reviewQueue: "Review queue",
    modelReleases: "Model releases",
    promptReleases: "Prompt releases",
    schemaReleases: "Extraction schema releases",
    legalRules: "Legal rule releases",
    localizationReleases: "Localization releases",
  },
  routeTitles: {
    overview: "Operations overview",
    reviews: "Professional reviews",
    dossiers: "Authorized dossiers",
    staff: "Staff access",
    organizations: "Organizations",
    privacyDeletions: "Privacy and deletions",
    audit: "Audit trail",
    governance: "Governance releases",
    aiRuntime: "Private AI runtime",
    localization: "Localization governance",
  },
  routeEyebrow: "AzylGo internal",
  routeLead: "Review current authoritative data for {route}. What you can see and change is limited by active capabilities and resource authority.",
  routeEmptyTitle: "No current items in {route}",
  routeEmptyBody: "Nothing has been returned for this authorized view. No data was changed.",
  blockedTitle: "This capability is not assigned",
  blockedBody: "The current staff identity cannot open this section. Access is never inferred from a role name.",
  unavailableTitle: "This internal service is not active",
  unavailableBody: "The required server contract is not available. No action was simulated and no data was changed.",
  readOnlyTitle: "No administrative action is available here",
  readOnlyBody: "This view uses authoritative data. Controls appear only after a real audited command contract is enabled.",
};

export const staffCatalogRegistry = Object.freeze({
  en: buildStaffMessages("en", englishSeed),
  ...staffLocalizedCatalogs,
}) satisfies Readonly<Record<AzylGoLocale, StaffMessages>>;

export const STAFF_UNTRANSLATED_ENGLISH_WHITELIST = Object.freeze([
  "common.status",
  "fields.id",
]) as readonly string[];

export function staffMessages(locale: AzylGoLocale | string | null | undefined): StaffMessages {
  return staffCatalogRegistry[locale as AzylGoLocale] ?? staffCatalogRegistry.en;
}
