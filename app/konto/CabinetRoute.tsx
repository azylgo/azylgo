"use client";

import { notFound } from "next/navigation";
import CabinetResourceScreen from "../../shared/ui/CabinetResourceScreen";
import { useCabinetLocale } from "../../shared/ui/CabinetLocaleContext";
import { cabinetMessages, type ApplicantRouteKey } from "../../shared/i18n/cabinet";
import DocumentUploadScreen from "./documents/DocumentUploadScreen";
import DocumentPackageStatusScreen from "./documents/DocumentPackageStatusScreen";
import DocumentViewerScreen from "./documents/DocumentViewerScreen";
import DraftCreationScreen from "./drafts/DraftCreationScreen";
import DraftWorkbenchScreen from "./drafts/DraftWorkbenchScreen";
import GrantInviteScreen from "./GrantInviteScreen";
import AccountSettingsScreen from "./AccountSettingsScreen";
import Link from "next/link";
import { accountHomeR2Messages } from "../content/account-home-r2";

type RouteSpec = {
  key: ApplicantRouteKey;
  endpoint: string;
  itemBase?: string;
  primary?: "documents" | "invite" | "export" | "drafts";
  command?: "completeTask" | "read" | "revoke" | "createExport";
};

function safeId(value: string | undefined) {
  if (!value || value.length > 128 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  return encodeURIComponent(value);
}

function routeFor(segments: string[]): RouteSpec | "upload" | "invite" | "draft-create"
  | { packageStatus: string } | { viewer: string } | { draft: string } | null {
  const [first, second, third] = segments;
  if (segments.length === 0) return { key: "today", endpoint: "/api/v2/me/dossier" };
  if (first === "sytuacja" && !second) return { key: "situation", endpoint: "/api/v2/me/dossier/proceedings", itemBase: "/konto/sytuacja/postepowania" };
  if (first === "sytuacja" && second === "postepowania" && safeId(third) && segments.length === 3) return { key: "proceeding", endpoint: `/api/v2/me/dossier/proceedings/${safeId(third)}` };
  if (first === "fakty" && !second) return { key: "facts", endpoint: "/api/v2/me/dossier/observations", itemBase: "/konto/fakty" };
  if (first === "fakty" && safeId(second) && segments.length === 2) return { key: "fact", endpoint: `/api/v2/me/dossier/observations/${safeId(second)}` };
  if (first === "konflikty" && !second) return { key: "conflicts", endpoint: "/api/v2/me/dossier/conflicts", itemBase: "/konto/konflikty" };
  if (first === "konflikty" && safeId(second) && segments.length === 2) return { key: "conflict", endpoint: `/api/v2/me/dossier/conflicts/${safeId(second)}` };
  if (first === "chronologia" && !second) return { key: "timeline", endpoint: "/api/v2/me/dossier/timeline" };
  if (first === "dokumenty" && !second) return { key: "documents", endpoint: "/api/v2/me/dossier/documents", itemBase: "/konto/dokumenty", primary: "documents" };
  if (first === "dokumenty" && second === "nowe" && segments.length === 2) return "upload";
  // The applicant sees a receipt and a plain status. Manual page assembly is a
  // staff task, so `/konto/dokumenty/studio/*` now resolves to the same status
  // screen instead of an editor.
  if (first === "dokumenty" && (second === "pakiet" || second === "studio")
    && safeId(third) && segments.length === 3) return { packageStatus: safeId(third)! };
  if (first === "dokumenty" && safeId(second) && segments.length === 2) return { viewer: safeId(second)! };
  if (first === "terminy" && !second) return { key: "deadlines", endpoint: "/api/v2/me/dossier/deadlines", itemBase: "/konto/terminy" };
  if (first === "terminy" && safeId(second) && segments.length === 2) return { key: "deadline", endpoint: `/api/v2/me/dossier/deadlines/${safeId(second)}` };
  if (first === "zadania" && !second) return { key: "tasks", endpoint: "/api/v2/me/dossier/tasks", itemBase: "/konto/zadania" };
  if (first === "zadania" && safeId(second) && segments.length === 2) return { key: "task", endpoint: `/api/v2/me/dossier/tasks/${safeId(second)}`, command: "completeTask" };
  if (first === "pisma" && !second) return { key: "drafts", endpoint: "/api/v2/me/dossier/drafts", itemBase: "/konto/pisma", primary: "drafts" };
  if (first === "pisma" && second === "nowe" && segments.length === 2) return "draft-create";
  if (first === "pisma" && safeId(second) && segments.length === 2) return { draft: safeId(second)! };
  if (first === "eksporty" && !second) return { key: "exports", endpoint: "/api/v2/me/dossier/exports", itemBase: "/konto/eksporty", command: "createExport" };
  if (first === "eksporty" && safeId(second) && segments.length === 2) return { key: "export", endpoint: `/api/v2/me/dossier/exports/${safeId(second)}` };
  if (first === "wspolpraca" && !second) return { key: "collaboration", endpoint: "/api/v2/me/dossier/grants", itemBase: "/konto/wspolpraca", primary: "invite" };
  if (first === "wspolpraca" && second === "zapros" && segments.length === 2) return "invite";
  if (first === "wspolpraca" && safeId(second) && segments.length === 2) return { key: "grant", endpoint: `/api/v2/me/dossier/grants/${safeId(second)}`, command: "revoke" };
  if (first === "powiadomienia" && !second) return { key: "notifications", endpoint: "/api/v2/me/dossier/notifications", itemBase: "/konto/powiadomienia" };
  if (first === "powiadomienia" && safeId(second) && segments.length === 2) return { key: "notifications", endpoint: `/api/v2/me/dossier/notifications/${safeId(second)}`, command: "read" };
  if (first === "aktywnosc" && !second) return { key: "activity", endpoint: "/api/v2/me/dossier/activity" };
  if (first === "ustawienia" && !second) return { key: "settings", endpoint: "/api/v2/me/dossier/privacy/preferences" };
  if (first === "ustawienia" && second === "prywatnosc" && segments.length === 2) return { key: "privacy", endpoint: "/api/v2/me/dossier/privacy", itemBase: "/konto/ustawienia/prywatnosc" };
  return null;
}

export default function ApplicantCabinetRoute({ segments }: { segments: string[] }) {
  const locale = useCabinetLocale();
  const copy = cabinetMessages(locale);
  if (segments.length === 1 && segments[0] === "ustawienia") return <AccountSettingsScreen locale={locale} />;
  const spec = routeFor(segments);
  if (!spec) notFound();
  if (spec === "upload") return <DocumentUploadScreen locale={locale} />;
  if (spec === "invite") return <GrantInviteScreen locale={locale} />;
  if (spec === "draft-create") return <DraftCreationScreen locale={locale} />;
  if ("packageStatus" in spec) return <DocumentPackageStatusScreen locale={locale} sessionId={spec.packageStatus} />;
  if ("viewer" in spec) return <DocumentViewerScreen locale={locale} documentId={spec.viewer} />;
  if ("draft" in spec) return <DraftWorkbenchScreen locale={locale} draftId={spec.draft} />;

  const primaryLink = spec.primary === "documents"
    ? { href: "/konto/dokumenty/nowe", label: copy.actions.addDocuments }
    : spec.primary === "invite"
      ? { href: "/konto/wspolpraca/zapros", label: copy.actions.invite }
      : spec.primary === "drafts"
        ? { href: "/konto/pisma/nowe", label: copy.drafting.createDraft }
      : undefined;
  const command = spec.command === "completeTask"
    ? { action: "complete", label: copy.actions.completeTask, requireVersion: true }
    : spec.command === "read"
      ? { action: "read", label: copy.actions.markRead, requireVersion: true }
      : spec.command === "revoke"
        ? { action: "revoke", label: copy.actions.revokeAccess, requireVersion: true }
    : spec.command === "createExport"
          ? {
              action: "create",
              label: copy.actions.createExport,
              requireVersion: true,
              payload: { exportKind: "case_bundle" },
            }
          : undefined;

  return (
    <>
    {spec.key === "drafts" && (
      <p><Link className="button button-secondary" href="/konto/pytania">{accountHomeR2Messages(locale).eventAction}</Link></p>
    )}
    <CabinetResourceScreen
      locale={locale}
      endpoint={spec.endpoint}
      routeCopy={copy.applicantRoutes[spec.key]}
      primaryLink={primaryLink}
      itemHref={spec.itemBase ? (id) => `${spec.itemBase}/${encodeURIComponent(id)}` : undefined}
      command={command}
    />
    </>
  );
}
