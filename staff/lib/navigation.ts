import type { StaffRouteKey } from "../i18n/staff";

export type StaffNavigationItem = {
  key: StaffRouteKey;
  href: string;
  anyCapability: readonly string[];
  endpoints: readonly string[];
};

export const STAFF_NAVIGATION = Object.freeze([
  { key: "overview", href: "/", anyCapability: ["operations.manage"], endpoints: ["/api/v2/internal/health", "/api/v2/internal/queues"] },
  { key: "reviews", href: "/reviews", anyCapability: ["dossier.review", "deadline.confirm", "draft.review"], endpoints: ["/api/v2/work/reviews"] },
  { key: "dossiers", href: "/dossiers", anyCapability: ["dossier.read"], endpoints: ["/api/v2/work/assignments"] },
  { key: "staff", href: "/staff", anyCapability: ["staff.manage"], endpoints: ["/api/v2/internal/staff", "/api/v2/internal/assignments", "/api/v2/internal/assignable-dossiers", "/api/v2/internal/jit", "/api/v2/internal/four-eye/actions"] },
  { key: "organizations", href: "/organizations", anyCapability: ["staff.manage"], endpoints: ["/api/v2/internal/organizations", "/api/v2/internal/four-eye/actions"] },
  { key: "privacyDeletions", href: "/privacy/deletions", anyCapability: ["privacy.manage"], endpoints: ["/api/v2/internal/privacy/deletions", "/api/v2/internal/four-eye/actions"] },
  { key: "audit", href: "/audit", anyCapability: ["audit.read"], endpoints: ["/api/v2/internal/audit"] },
  { key: "governance", href: "/governance", anyCapability: ["governance.manage"], endpoints: ["/api/v2/internal/governance", "/api/v2/internal/four-eye/actions"] },
  { key: "aiRuntime", href: "/ai-runtime", anyCapability: ["governance.manage"], endpoints: ["/api/v2/internal/ai-runtime", "/api/v2/internal/four-eye/actions"] },
  { key: "localization", href: "/localization", anyCapability: ["governance.manage"], endpoints: ["/api/v2/internal/localization", "/api/v2/internal/four-eye/actions"] },
] as const satisfies readonly StaffNavigationItem[]);

export function staffRoute(key: StaffRouteKey): StaffNavigationItem {
  const route = STAFF_NAVIGATION.find((item) => item.key === key);
  if (!route) throw new Error("STAFF_ROUTE_NOT_CONFIGURED");
  return route;
}

export function hasAnyCapability(
  capabilities: ReadonlySet<string> | readonly string[],
  required: readonly string[],
) {
  const available = capabilities instanceof Set ? capabilities : new Set(capabilities);
  return required.some((capability) => available.has(capability));
}

export function visibleStaffNavigation(capabilities: ReadonlySet<string> | readonly string[]) {
  return STAFF_NAVIGATION.filter((item) => hasAnyCapability(capabilities, item.anyCapability));
}

export function isCurrentStaffRoute(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}
