import type { AzylGoLocale } from "../../lib/azylgo-locale";
import type { GroundedDraftErrorCode } from "../contracts/cabinet";
import { cabinetLocalizedCatalogs } from "./cabinet-locales";

export type ApplicantRouteKey =
  | "today" | "situation" | "proceeding" | "facts" | "fact" | "conflicts" | "conflict"
  | "timeline" | "documents" | "document" | "upload" | "studio" | "deadlines" | "deadline"
  | "tasks" | "task" | "drafts" | "draft" | "exports" | "export" | "collaboration" | "invite"
  | "grant" | "notifications" | "activity" | "settings" | "privacy";

export type ProfessionalRouteKey =
  | "workspace" | "assignments" | "assignment" | "dossier" | "documents" | "document"
  | "facts" | "fact" | "proceedings" | "proceeding" | "deadlines" | "tasks" | "drafts";

export type CabinetRouteCopy = {
  eyebrow: string;
  title: string;
  lead: string;
  emptyTitle: string;
  emptyBody: string;
};

export type CabinetMessages = {
  shell: {
    applicantWorkspace: string;
    professionalWorkspace: string;
    navigation: string;
    account: string;
    openMenu: string;
    closeMenu: string;
  };
  common: {
    loading: string;
    loadingDetail: string;
    retry: string;
    back: string;
    open: string;
    status: string;
    updated: string;
    due: string;
    unknown: string;
    blockedTitle: string;
    blockedBody: string;
    conflictTitle: string;
    conflictBody: string;
    errorTitle: string;
    errorBody: string;
    requestReference: string;
    reloadLatest: string;
    itemsCount: string;
    noTitle: string;
  };
  actions: {
    addDocuments: string;
    invite: string;
    createExport: string;
    completeTask: string;
    markRead: string;
    revokeAccess: string;
    saveOrder: string;
    rotate: string;
    remove: string;
    chooseFiles: string;
    uploadFiles: string;
    uploadPreparing: string;
    uploadActive: string;
    uploadComplete: string;
    uploadFailed: string;
    uploadUnsupported: string;
    createDocument: string;
    downloadDocument: string;
    moveEarlier: string;
    moveLater: string;
  };
  assembly: {
    processing: string;
    ready: string;
    partial: string;
    manual: string;
    privacy: string;
    documentTitle: string;
    startNewDocument: string;
    keepWithPrevious: string;
    confirmDocuments: string;
    confirmingDocuments: string;
    documentFallback: string;
    pagePreview: string;
  };
  drafting: {
    createDraft: string;
    creatingDraft: string;
    privacyNotice: string;
    kindLabel: string;
    kinds: {
      application: string;
      appeal: string;
      statement: string;
      request: string;
    };
    waitingTitle: string;
    waitingBody: string;
    failedTitle: string;
    failedBody: string;
    bodyTitle: string;
    sourcesTitle: string;
    observationSource: string;
    legalSource: string;
    requestReview: string;
    requestingReview: string;
    exportPdf: string;
    exportingPdf: string;
    reviewRequested: string;
    notSubmitted: string;
    openLegalSource: string;
    errors: Record<GroundedDraftErrorCode, string>;
  };
  nav: {
    today: string;
    situation: string;
    documents: string;
    facts: string;
    timeline: string;
    deadlines: string;
    tasks: string;
    drafts: string;
    collaboration: string;
    notifications: string;
    settings: string;
    assignments: string;
    professionalCases: string;
  };
  applicantRoutes: Record<ApplicantRouteKey, CabinetRouteCopy>;
  professionalRoutes: Record<ProfessionalRouteKey, CabinetRouteCopy>;
};

const route = (eyebrow: string, title: string, lead: string, emptyTitle: string, emptyBody: string): CabinetRouteCopy => ({
  eyebrow, title, lead, emptyTitle, emptyBody,
});

const english: CabinetMessages = {
  shell: {
    applicantWorkspace: "Your AzylGo case",
    professionalWorkspace: "Professional workspace",
    navigation: "Workspace navigation",
    account: "Account and language",
    openMenu: "Open navigation",
    closeMenu: "Close navigation",
  },
  common: {
    loading: "Loading",
    loadingDetail: "We are retrieving the latest information. Nothing is being changed.",
    retry: "Try again",
    back: "Back",
    open: "Open",
    status: "Status",
    updated: "Updated",
    due: "Due",
    unknown: "Not available",
    blockedTitle: "This information is not available to this account",
    blockedBody: "Access may have expired or require a current invitation. No data was changed.",
    conflictTitle: "A newer version is available",
    conflictBody: "Your change was not applied. Load the latest version and review it before trying again.",
    errorTitle: "We could not load this section",
    errorBody: "Your data is still safe. Check the connection and try again.",
    requestReference: "Support reference",
    reloadLatest: "Load latest version",
    itemsCount: "Items",
    noTitle: "Untitled item",
  },
  actions: {
    addDocuments: "Add documents",
    invite: "Invite a trusted person",
    createExport: "Create export",
    completeTask: "Mark task complete",
    markRead: "Mark as read",
    revokeAccess: "Revoke access",
    saveOrder: "Save page order",
    rotate: "Rotate page",
    remove: "Remove",
    chooseFiles: "Choose photos or PDF files",
    uploadFiles: "Upload selected files",
    uploadPreparing: "Preparing a protected upload",
    uploadActive: "Uploading",
    uploadComplete: "Uploaded",
    uploadFailed: "Upload failed",
    uploadUnsupported: "This file type is not supported. Use JPEG, PNG, HEIC, WebP or PDF.",
    createDocument: "Create document from these pages",
    downloadDocument: "Download document PDF",
    moveEarlier: "Move page earlier",
    moveLater: "Move page later",
  },
  assembly: {
    processing: "Private document suggestions are still being prepared. You can arrange the pages manually now.",
    ready: "AzylGo suggested document groups and page order. Check every group before confirming it.",
    partial: "Some suggestions are ready. Check every page; pages without a reliable suggestion remain separate.",
    manual: "Automatic grouping is unavailable. Your pages are safe and you can group them manually.",
    privacy: "Only bounded OCR text is processed inside AzylGo's private AI environment. Original photos and PDFs stay in protected storage. Nothing is shared or submitted.",
    documentTitle: "Document title",
    startNewDocument: "Start a new document with this page",
    keepWithPrevious: "Keep this page in the previous document",
    confirmDocuments: "Confirm {count} documents",
    confirmingDocuments: "Confirming documents",
    documentFallback: "Document {number}",
    pagePreview: "Page {number} preview",
  },
  drafting: {
    createDraft: "Create cited draft",
    creatingDraft: "Creating cited draft",
    privacyNotice: "AzylGo uses only confirmed observations, immutable source anchors and approved public legal sources inside the private AI environment. Nothing is sent to an authority.",
    kindLabel: "Type of draft",
    kinds: {
      application: "Application",
      appeal: "Appeal",
      statement: "Statement",
      request: "Request",
    },
    waitingTitle: "Your cited draft is being prepared",
    waitingBody: "The private AI is checking every paragraph against the confirmed dossier sources and approved legal sources.",
    failedTitle: "The draft needs manual attention",
    failedBody: "No unsupported text was saved. Your confirmed information is unchanged.",
    bodyTitle: "Draft text",
    sourcesTitle: "Cited sources",
    observationSource: "Confirmed dossier source",
    legalSource: "Approved public legal source",
    requestReview: "Send draft for professional review",
    requestingReview: "Sending for review",
    exportPdf: "Create draft PDF",
    exportingPdf: "Creating draft PDF",
    reviewRequested: "Professional review requested",
    notSubmitted: "This is a working draft. AzylGo has not sent it to any authority.",
    openLegalSource: "Open public source",
    errors: {
      LEGAL_SOURCE_TOO_LARGE: "An approved legal source is too large to use safely.",
      LEGAL_SOURCE_INVALID: "An approved legal source is not valid structured data.",
      CONFIRMED_SOURCES_REQUIRED: "Confirm at least one sourced fact before creating a draft.",
      SOURCE_SET_TOO_LARGE: "This source set is too large for one safe draft. Split the task into smaller drafts.",
      APPROVED_LEGAL_SOURCES_REQUIRED: "No approved public legal source is active for this draft yet.",
      SOURCE_INTEGRITY_FAILED: "A confirmed dossier source did not pass its integrity check.",
      LEGAL_SOURCE_INTEGRITY_FAILED: "An approved public legal source did not pass its integrity check.",
    },
  },
  nav: {
    today: "Today",
    situation: "My situation",
    documents: "Documents",
    facts: "Facts and conflicts",
    timeline: "Timeline",
    deadlines: "Deadlines",
    tasks: "Tasks",
    drafts: "Drafts and exports",
    collaboration: "People with access",
    notifications: "Notifications",
    settings: "Settings and privacy",
    assignments: "Assignments",
    professionalCases: "Case workspace",
  },
  applicantRoutes: {
    today: route("Today", "What needs your attention", "AzylGo shows the next real action from your dossier. It does not send anything to an authority for you.", "There is no next action yet", "Your dossier is available. New requests, tasks and deadlines will appear here when they exist."),
    situation: route("Dossier", "My situation", "Review people, procedures and the current state of your dossier.", "No procedure has been recorded", "Add or confirm information only when it is known. AzylGo will not guess a legal status."),
    proceeding: route("Procedure", "Procedure details", "See the recorded status, sources and connected dates.", "This procedure is not available", "It may have been removed or you may no longer have access."),
    facts: route("Dossier", "Facts and observations", "Separate what a source says from what still needs your confirmation.", "No facts have been recorded", "Confirmed and proposed observations will appear here with their source."),
    fact: route("Observation", "Fact details", "Review the source, confidence and confirmation state before relying on this information.", "This observation is not available", "It may have been replaced or removed."),
    conflicts: route("Quality check", "Conflicting information", "Review values that disagree. AzylGo never resolves a material conflict silently.", "No unresolved conflicts", "Any future contradiction will be listed here for a person to review."),
    conflict: route("Conflict", "Compare conflicting values", "Choose only after checking the original sources.", "This conflict is not available", "It may already have been resolved by an authorized person."),
    timeline: route("Dossier", "Timeline", "Dates and events are shown with their source and verification state.", "The timeline is empty", "Events will appear after a document or person confirms them."),
    documents: route("Evidence", "Documents", "Upload, group and review photos and PDFs without losing their originals.", "No documents yet", "Add photos or PDF files when you are ready. Originals remain separate from derived pages."),
    document: route("Document", "Document viewer", "Inspect pages, processing state and confirmed metadata.", "This document is not available", "It may still be processing or you may no longer have access."),
    upload: route("Documents", "Add photos and PDF files", "Files are uploaded directly to protected EU storage when a safe upload session is available.", "No files selected", "Choose one or more supported files. Upload starts only after you confirm."),
    studio: route("Document studio", "Arrange and confirm pages", "Check page order and orientation before creating a dossier document.", "No pages in this session", "Upload files first or return to Documents."),
    deadlines: route("Time", "Deadlines", "Every date shows whether it is proposed, confirmed or calculated from a verified rule.", "No confirmed deadlines", "AzylGo will not invent a date. Candidates appear only with their source and confirmation state."),
    deadline: route("Deadline", "Deadline details", "Check the source, rule and confirmation state before taking action.", "This deadline is not available", "It may have been changed or removed."),
    tasks: route("Work", "Tasks and requests", "See actions requested from you and the evidence connected to them.", "No open tasks", "Completed work and new requests will appear here."),
    task: route("Task", "Task details", "Review the request and its evidence before marking it complete.", "This task is not available", "It may already be complete or no longer assigned to you."),
    drafts: route("Writing", "Drafts", "Review generated text, sources and versions. Drafts are never sent automatically.", "No drafts yet", "Create a draft only when the dossier has enough confirmed information."),
    draft: route("Draft", "Draft workbench", "Compare versions and sources before approving text for export or printing.", "This draft is not available", "It may still be generating or may have been removed."),
    exports: route("Copies", "Exports", "Create a downloadable copy with a clear scope and audit record.", "No exports", "An export appears here only after you request one."),
    export: route("Export", "Export status", "Check what was included, who requested it and whether the file is ready.", "This export is not available", "It may have expired or still be processing."),
    collaboration: route("Access", "People with access", "See who can view or work on your dossier and revoke access when appropriate.", "Nobody else has access", "Only you can currently access this dossier."),
    invite: route("Access", "Invite a trusted person", "Choose a limited role and expiry. The invited person receives only the granted capabilities.", "No invitation has been created", "Enter the requested details and review the scope before sending."),
    grant: route("Access", "Access grant", "Review capability, status, expiry and recorded activity for this grant.", "This access grant is not available", "It may have expired or been revoked."),
    notifications: route("Updates", "Notifications", "Operational updates appear here without sensitive details in browser notifications.", "No unread notifications", "New dossier activity will appear here when it needs your attention."),
    activity: route("Transparency", "Activity history", "Review sensitive reads, downloads, exports and changes recorded for your dossier.", "No activity to show", "Audited activity will appear here when it exists."),
    settings: route("Account", "Settings", "Manage language, notification preferences and account controls.", "No additional settings", "Your current account settings remain unchanged."),
    privacy: route("Privacy", "Privacy controls", "Request access, correction, export or deletion through a tracked privacy workflow.", "No privacy requests", "A request appears here only after you submit it."),
  },
  professionalRoutes: {
    workspace: route("Professional workspace", "Assigned work", "Only dossiers covered by a current grant or assignment are shown.", "No active assignments", "New work will appear only after an applicant or organization grants access."),
    assignments: route("Work queue", "Assignments", "Review scope, urgency and qualification requirements before opening a dossier.", "No assignments", "There is no work assigned to this account."),
    assignment: route("Assignment", "Assignment details", "Confirm scope and access before reviewing dossier information.", "This assignment is not available", "It may have expired, been withdrawn or require another qualification."),
    dossier: route("Assigned dossier", "Dossier overview", "Work only within the active grant and record the basis for material conclusions.", "This dossier is not available", "The assignment or grant may no longer be active."),
    documents: route("Assigned dossier", "Documents", "Review originals, pages, processing state and confirmed metadata.", "No documents", "No document is available within this assignment."),
    document: route("Document", "Professional document viewer", "Review source pages without changing the applicant's original upload.", "This document is not available", "It may be outside the current assignment scope."),
    facts: route("Assigned dossier", "Facts and conflicts", "Confirm or challenge observations with a source and written basis.", "No observations", "There are no observations within this assignment."),
    fact: route("Observation", "Observation review", "Review provenance, confidence and any conflicting value.", "This observation is not available", "It may be outside the active assignment."),
    proceedings: route("Assigned dossier", "Procedures", "Review procedural status and source-backed events.", "No procedures", "No procedure is recorded within this assignment."),
    proceeding: route("Procedure", "Procedure review", "Check status, events and connected deadlines.", "This procedure is not available", "It may be outside the active assignment."),
    deadlines: route("Assigned dossier", "Deadlines", "Verify sources and rules before confirming a deadline candidate.", "No deadlines", "No deadline is available within this assignment."),
    tasks: route("Assigned dossier", "Tasks and requests", "Coordinate requests without exposing the dossier outside its grant.", "No open tasks", "There is no open task within this assignment."),
    drafts: route("Assigned dossier", "Draft review", "Review sources, versions and approval state. Nothing is sent automatically.", "No drafts", "There is no draft within this assignment."),
  },
};

export const cabinetCatalogRegistry = Object.freeze({
  en: english,
  ...cabinetLocalizedCatalogs,
}) satisfies Readonly<Record<AzylGoLocale, CabinetMessages>>;

// Identical full sentences are rejected for non-English packs. This whitelist
// is intentionally path-based and limited to reviewed cross-language terms.
export const CABINET_UNTRANSLATED_ENGLISH_WHITELIST = Object.freeze([
  "common.status",
]) as readonly string[];

export function cabinetMessages(locale: AzylGoLocale | string | null | undefined): CabinetMessages {
  return cabinetCatalogRegistry[locale as AzylGoLocale] ?? cabinetCatalogRegistry.en;
}
