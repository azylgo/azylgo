"use client";

import { notFound } from "next/navigation";
import type { ProfessionalRouteKey } from "../../shared/i18n/cabinet";
import { cabinetMessages } from "../../shared/i18n/cabinet";
import { useCabinetLocale } from "../../shared/ui/CabinetLocaleContext";
import CabinetResourceScreen from "../../shared/ui/CabinetResourceScreen";
import DocumentViewerScreen from "../konto/documents/DocumentViewerScreen";
import ProfessionalPackageReviewScreen from "./ProfessionalPackageReviewScreen";
import ProfessionalReviewScreen from "./ProfessionalReviewScreen";

type ProfessionalSpec = {
  key: ProfessionalRouteKey;
  endpoint: string;
  itemBase?: string;
};

function safeId(value: string | undefined) {
  if (!value || value.length > 128 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  return encodeURIComponent(value);
}

type ProfessionalRouteSpec = ProfessionalSpec | { viewer: { dossierId: string; documentId: string } };

function routeFor(segments: string[]): ProfessionalRouteSpec | null {
  const [first, second, third, fourth] = segments;
  if (segments.length === 0) return { key: "workspace", endpoint: "/api/v2/work/assignments", itemBase: "/profesjonalista/przydzialy" };
  if (first === "przydzialy" && !second) return { key: "assignments", endpoint: "/api/v2/work/assignments", itemBase: "/profesjonalista/przydzialy" };
  if (first === "przydzialy" && safeId(second) && segments.length === 2) return { key: "assignment", endpoint: `/api/v2/work/assignments/${safeId(second)}` };
  if (first !== "sprawy" || !safeId(second)) return null;
  const dossierRoot = `/api/v2/work/dossiers/${safeId(second)}`;
  const pageRoot = `/profesjonalista/sprawy/${safeId(second)}`;
  if (!third) return { key: "dossier", endpoint: dossierRoot };
  if (third === "dokumenty" && !fourth) return { key: "documents", endpoint: `${dossierRoot}/documents`, itemBase: `${pageRoot}/dokumenty` };
  if (third === "dokumenty" && safeId(fourth) && segments.length === 4) {
    return { viewer: { dossierId: safeId(second)!, documentId: safeId(fourth)! } };
  }
  if (third === "fakty" && !fourth) return { key: "facts", endpoint: `${dossierRoot}/observations`, itemBase: `${pageRoot}/fakty` };
  if (third === "fakty" && safeId(fourth) && segments.length === 4) return { key: "fact", endpoint: `${dossierRoot}/observations/${safeId(fourth)}` };
  if (third === "postepowania" && !fourth) return { key: "proceedings", endpoint: `${dossierRoot}/proceedings`, itemBase: `${pageRoot}/postepowania` };
  if (third === "postepowania" && safeId(fourth) && segments.length === 4) return { key: "proceeding", endpoint: `${dossierRoot}/proceedings/${safeId(fourth)}` };
  if (third === "terminy" && !fourth) return { key: "deadlines", endpoint: `${dossierRoot}/deadlines`, itemBase: `${pageRoot}/terminy` };
  if (third === "zadania" && !fourth) return { key: "tasks", endpoint: `${dossierRoot}/tasks`, itemBase: `${pageRoot}/zadania` };
  if (third === "pisma" && !fourth) return { key: "drafts", endpoint: `${dossierRoot}/drafts`, itemBase: `${pageRoot}/pisma` };
  return null;
}

export default function ProfessionalRoute({ segments }: { segments: string[] }) {
  const locale = useCabinetLocale();
  if (segments.length === 1 && segments[0] === "przeglady") {
    return <ProfessionalReviewScreen locale={locale} />;
  }
  if (segments.length === 2 && segments[0] === "przeglady" && safeId(segments[1])) {
    return <ProfessionalPackageReviewScreen locale={locale} reviewId={segments[1]} />;
  }
  const copy = cabinetMessages(locale);
  const spec = routeFor(segments);
  if (!spec) notFound();
  if ("viewer" in spec) {
    return (
      <DocumentViewerScreen
        locale={locale}
        mode="professional"
        dossierId={spec.viewer.dossierId}
        documentId={spec.viewer.documentId}
      />
    );
  }
  return (
    <CabinetResourceScreen
      locale={locale}
      endpoint={spec.endpoint}
      routeCopy={copy.professionalRoutes[spec.key]}
      itemHref={spec.itemBase ? (id) => `${spec.itemBase}/${encodeURIComponent(id)}` : undefined}
    />
  );
}
