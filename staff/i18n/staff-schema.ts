import type { AzylGoLocale } from "../../lib/azylgo-locale";
import { cabinetCatalogRegistry } from "../../shared/i18n/cabinet";

export const STAFF_ROUTE_KEYS = [
  "overview",
  "reviews",
  "dossiers",
  "staff",
  "organizations",
  "privacyDeletions",
  "audit",
  "governance",
  "aiRuntime",
  "localization",
] as const;

export type StaffRouteKey = (typeof STAFF_ROUTE_KEYS)[number];

export type StaffRouteCopy = {
  eyebrow: string;
  title: string;
  lead: string;
  emptyTitle: string;
  emptyBody: string;
};

export type StaffMessages = {
  meta: { title: string; description: string };
  shell: {
    workspace: string;
    accessBoundary: string;
    navigation: string;
    openMenu: string;
    languageLabel: string;
    skipLink: string;
    identityLoading: string;
    identityLoadingBody: string;
    identityBlocked: string;
    identityBlockedBody: string;
    identityError: string;
    identityErrorBody: string;
    noAuthorizedSections: string;
    noAuthorizedSectionsBody: string;
  };
  common: {
    loading: string;
    loadingDetail: string;
    retry: string;
    status: string;
    updated: string;
    due: string;
    unknown: string;
    errorTitle: string;
    errorBody: string;
    requestReference: string;
    itemsCount: string;
    blockedTitle: string;
    blockedBody: string;
    unavailableTitle: string;
    unavailableBody: string;
    readOnlyTitle: string;
    readOnlyBody: string;
  };
  fields: {
    id: string;
    database: string;
    processing: string;
    reviews: string;
    incidents: string;
    stage: string;
    oldest: string;
    capabilities: string;
    qualifications: string;
    members: string;
    jurisdiction: string;
    kind: string;
    requiredReviewLevel: string;
    priority: string;
    authority: string;
    revision: string;
    action: string;
    outcome: string;
    actor: string;
    target: string;
    purpose: string;
    created: string;
  };
  sections: {
    processingQueue: string;
    reviewQueue: string;
    modelReleases: string;
    promptReleases: string;
    schemaReleases: string;
    legalRules: string;
    localizationReleases: string;
  };
  routes: Record<StaffRouteKey, StaffRouteCopy>;
};

export type StaffLocaleSeed = Omit<StaffMessages, "common" | "routes"> & {
  routeTitles: Record<StaffRouteKey, string>;
  routeEyebrow: string;
  routeLead: string;
  routeEmptyTitle: string;
  routeEmptyBody: string;
  blockedTitle: string;
  blockedBody: string;
  unavailableTitle: string;
  unavailableBody: string;
  readOnlyTitle: string;
  readOnlyBody: string;
};

function interpolate(template: string, route: string) {
  return template.replaceAll("{route}", route);
}

export function buildStaffMessages(locale: AzylGoLocale, seed: StaffLocaleSeed): StaffMessages {
  const cabinet = cabinetCatalogRegistry[locale];
  const routes = Object.fromEntries(STAFF_ROUTE_KEYS.map((key) => {
    const title = seed.routeTitles[key];
    return [key, {
      eyebrow: seed.routeEyebrow,
      title,
      lead: interpolate(seed.routeLead, title),
      emptyTitle: interpolate(seed.routeEmptyTitle, title),
      emptyBody: seed.routeEmptyBody,
    } satisfies StaffRouteCopy];
  })) as Record<StaffRouteKey, StaffRouteCopy>;

  return {
    meta: seed.meta,
    shell: seed.shell,
    common: {
      loading: cabinet.common.loading,
      loadingDetail: cabinet.common.loadingDetail,
      retry: cabinet.common.retry,
      status: cabinet.common.status,
      updated: cabinet.common.updated,
      due: cabinet.common.due,
      unknown: cabinet.common.unknown,
      errorTitle: cabinet.common.errorTitle,
      errorBody: cabinet.common.errorBody,
      requestReference: cabinet.common.requestReference,
      itemsCount: cabinet.common.itemsCount,
      blockedTitle: seed.blockedTitle,
      blockedBody: seed.blockedBody,
      unavailableTitle: seed.unavailableTitle,
      unavailableBody: seed.unavailableBody,
      readOnlyTitle: seed.readOnlyTitle,
      readOnlyBody: seed.readOnlyBody,
    },
    fields: seed.fields,
    sections: seed.sections,
    routes,
  };
}
