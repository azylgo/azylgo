import type { V118WorkspaceState } from "../db/v118";
import type { V122LegalCoreState } from "./v122-legal-core";
import { AZYLGO_RELEASE } from "./release";

export const V127_DRAFT_KINDS = ["address_change"] as const;

export type V127DraftKind = (typeof V127_DRAFT_KINDS)[number];
export type V127DraftStatus = "draft" | "pending_review" | "changes_requested" | "reviewed";

export type V127AddressDraftFields = {
  applicantName: string;
  previousAddress: string;
  newAddress: string;
  recipientName: string;
  recipientAddress: string;
  caseNumber: string;
  place: string;
  documentDate: string;
  additionalInformation: string;
};

export type V127LegalDraft = {
  id: string;
  profileId: string;
  kind: V127DraftKind;
  status: V127DraftStatus;
  fields: V127AddressDraftFields;
  renderedText: string;
  sourceIds: string[];
  decisionNote: string;
  reviewedAt: string | null;
  updatedAt: string;
};

export type V127TaskStatus = "active" | "available" | "completed" | "waiting";

export type V127LegalTask = {
  key: string;
  status: V127TaskStatus;
  title: string;
  reason: string;
  action: string;
  href: string;
};

export type V127LegalWorkspaceState = {
  release: typeof AZYLGO_RELEASE;
  tasks: V127LegalTask[];
  primaryTask: V127LegalTask;
  drafts: V127LegalDraft[];
};

const DEFAULT_FIELDS: V127AddressDraftFields = {
  applicantName: "",
  previousAddress: "",
  newAddress: "",
  recipientName: "",
  recipientAddress: "",
  caseNumber: "",
  place: "",
  documentDate: "",
  additionalInformation: "",
};

export function defaultV127AddressDraftFields(applicantName = ""): V127AddressDraftFields {
  return { ...DEFAULT_FIELDS, applicantName: applicantName.trim().slice(0, 160) };
}

function cleanLine(value: unknown, maxLength: number) {
  return typeof value === "string"
    ? value.replace(/\r\n?/g, "\n").replace(/[\t\f\v]+/g, " ").trim().slice(0, maxLength)
    : "";
}

export function normalizeV127AddressDraftFields(value: unknown): V127AddressDraftFields {
  const input = value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  return {
    applicantName: cleanLine(input.applicantName, 160),
    previousAddress: cleanLine(input.previousAddress, 500),
    newAddress: cleanLine(input.newAddress, 500),
    recipientName: cleanLine(input.recipientName, 240),
    recipientAddress: cleanLine(input.recipientAddress, 500),
    caseNumber: cleanLine(input.caseNumber, 120),
    place: cleanLine(input.place, 120),
    documentDate: cleanLine(input.documentDate, 10),
    additionalInformation: cleanLine(input.additionalInformation, 2000),
  };
}

export function validateV127AddressDraftFields(fields: V127AddressDraftFields) {
  const missing: string[] = [];
  if (fields.applicantName.length < 2) missing.push("imię i nazwisko");
  if (fields.previousAddress.length < 5) missing.push("poprzedni adres");
  if (fields.newAddress.length < 5) missing.push("nowy adres");
  if (fields.recipientName.length < 3) missing.push("nazwa organu");
  if (fields.recipientAddress.length < 5) missing.push("adres organu");
  if (fields.place.length < 2) missing.push("miejscowość");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fields.documentDate)) missing.push("data pisma");
  return missing;
}

export function renderV127AddressDraft(fields: V127AddressDraftFields) {
  const caseLine = fields.caseNumber ? `Sygnatura / numer sprawy: ${fields.caseNumber}\n` : "";
  const additional = fields.additionalInformation
    ? `\nDodatkowa informacja:\n${fields.additionalInformation}\n`
    : "";
  return `${fields.place}, ${fields.documentDate}

${fields.applicantName}
${fields.newAddress}

${fields.recipientName}
${fields.recipientAddress}

${caseLine}
ZAWIADOMIENIE O ZMIANIE ADRESU DO KORESPONDENCJI

Na podstawie art. 41 § 1 Kodeksu postępowania administracyjnego zawiadamiam o zmianie mojego adresu do korespondencji w prowadzonym postępowaniu.

Poprzedni adres:
${fields.previousAddress}

Nowy adres do korespondencji:
${fields.newAddress}

Proszę o kierowanie dalszej korespondencji w tej sprawie na wskazany wyżej nowy adres.
${additional}
______________________________
czytelny podpis
`;
}

function task(
  key: string,
  status: V127TaskStatus,
  title: string,
  reason: string,
  action: string,
  href: string,
): V127LegalTask {
  return { key, status, title, reason, action, href };
}

export function buildV127LegalTasks(
  workspace: V118WorkspaceState,
  legalCore: V122LegalCoreState,
  drafts: V127LegalDraft[],
): { tasks: V127LegalTask[]; primaryTask: V127LegalTask } {
  const documents = workspace.documents;
  const needsAnalysis = documents.some((document) =>
    document.analysisStatus === "not_started" || document.analysisStatus === "failed");
  const needsReview = documents.some((document) => document.analysisStatus === "needs_review")
    || workspace.pendingReviewCount > 0;
  const latestDraft = drafts[0];
  const tasks: V127LegalTask[] = [
    task(
      "legal_map",
      legalCore.completed ? "completed" : "active",
      legalCore.completed ? "Mapa prawna jest zapisana" : "Uzupełnij mapę prawną",
      legalCore.completed
        ? "Trzy postępowania są pokazane osobno. Niepewne fakty nadal są oznaczone jako niepotwierdzone."
        : "Bez tych odpowiedzi system nie wybierze bezpiecznie kolejnego kroku.",
      legalCore.completed ? "Otwórz mapę" : "Uzupełnij teraz",
      legalCore.completed ? "#legal-map" : "/konto/mapa-prawna",
    ),
    task(
      "documents",
      documents.length === 0 ? (legalCore.completed ? "active" : "available") : "completed",
      documents.length === 0 ? "Dodaj pisma i decyzje" : `Dokumenty dodane: ${documents.length}`,
      documents.length === 0
        ? "Oryginał dokumentu jest ważniejszy niż opis z pamięci. Możesz dodać PDF albo zdjęcia."
        : "Pliki są zapisane w profilu. Wynik rozpoznania nie jest jeszcze ustaleniem prawnym.",
      documents.length === 0 ? "Dodaj dokument" : "Zobacz dokumenty",
      "#document-inbox",
    ),
    task(
      "document_analysis",
      needsAnalysis ? "active" : needsReview ? "waiting" : documents.length ? "completed" : "available",
      needsAnalysis ? "Uruchom rozpoznanie dokumentu" : needsReview ? "Poczekaj na sprawdzenie dokumentu" : "Rozpoznanie dokumentów",
      needsAnalysis
        ? "OCR może odczytać organ, sygnaturę i daty, ale wynik zawsze trzeba porównać z oryginałem."
        : needsReview
          ? "Reviewer porówna wynik z oryginałem. AzylGo nie liczy terminu z niepotwierdzonej daty."
          : documents.length ? "Nie ma dokumentu oczekującego na analizę." : "Ten krok pojawi się po dodaniu dokumentu.",
      needsAnalysis ? "Przejdź do dokumentu" : needsReview ? "Zobacz status" : "Zobacz dokumenty",
      "#document-inbox",
    ),
    task(
      "address_letter",
      latestDraft?.status === "pending_review"
        ? "waiting"
        : latestDraft?.status === "reviewed"
          ? "completed"
          : latestDraft?.status === "changes_requested"
            ? "active"
            : "available",
      latestDraft?.status === "pending_review"
        ? "Pismo czeka na sprawdzenie"
        : latestDraft?.status === "reviewed"
          ? "Pismo sprawdzone — możesz je wydrukować"
          : latestDraft?.status === "changes_requested"
            ? "Popraw pismo zgodnie z uwagą"
            : "Przygotuj zawiadomienie o zmianie adresu",
      latestDraft?.status === "pending_review"
        ? "Zapisanie i sprawdzenie nie oznacza wysłania pisma do urzędu."
        : latestDraft?.status === "reviewed"
          ? "Przed złożeniem jeszcze raz porównaj dane, podpisz pismo i zachowaj potwierdzenie."
          : latestDraft?.status === "changes_requested"
            ? latestDraft.decisionNote || "Reviewer wskazał element wymagający korekty."
            : "Generator przygotuje polski projekt. Organ i adres musisz potwierdzić z ostatnim pismem.",
      latestDraft?.status === "reviewed" ? "Otwórz do druku" : latestDraft ? "Otwórz projekt" : "Przygotuj projekt",
      latestDraft?.status === "reviewed" ? `/konto/pisma/${latestDraft.id}` : "#legal-letter-studio",
    ),
  ];

  const activePriority = ["legal_map", "address_letter", "documents", "document_analysis"];
  const primaryActiveKey = activePriority.find((key) =>
    tasks.some((item) => item.key === key && item.status === "active"));
  const normalizedTasks = tasks.map((item) =>
    item.status === "active" && item.key !== primaryActiveKey
      ? { ...item, status: "available" as const }
      : item);
  const primaryTask = normalizedTasks.find((item) => item.status === "active")
    ?? normalizedTasks.find((item) => item.status === "waiting")
    ?? task(
      "monitor_case",
      "active",
      "Sprawdź, czy masz nowe pismo z urzędu",
      "Jeżeli dostaniesz decyzję, wezwanie albo kopertę z datą odbioru, dodaj je do AzylGo. Nie zgaduj terminu z pamięci.",
      "Przejdź do dokumentów",
      "#document-inbox",
    );
  return { tasks: normalizedTasks, primaryTask };
}
