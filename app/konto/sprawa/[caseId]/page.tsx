import { redirect } from "next/navigation";

export default async function RetiredCasePage({ params }: { params: Promise<{ caseId: string }> }) {
  const { caseId } = await params;
  const safeId = /^[A-Za-z0-9_-]{1,128}$/.test(caseId) ? encodeURIComponent(caseId) : "";
  redirect(safeId ? `/profesjonalista/sprawy/${safeId}` : "/profesjonalista");
}
