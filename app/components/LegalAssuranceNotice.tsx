import { humanReviewPolicy, LEGAL_SOURCES, type HumanReviewPolicyId } from "../../lib/legal-assurance";

export function LegalAssuranceNotice({ policyId }: { policyId: HumanReviewPolicyId }) {
  const policy = humanReviewPolicy(policyId);
  const reviewedAt = policy.sourceIds
    .map((sourceId) => LEGAL_SOURCES[sourceId].reviewedAt)
    .sort()
    .at(0);

  return <section className={`legal-assurance-notice ${policy.level}`} aria-label="Kontrola prawna i źródła">
    <span className="legal-assurance-status">{policy.level === "required" ? "KONTROLA CZŁOWIEKA: WYMAGANA" : "KONTROLA PRZED WYSŁANIEM"}</span>
    <h2>{policy.title}</h2>
    <p>{policy.instruction}</p>
    <small>Źródła urzędowe sprawdzone: {reviewedAt}</small>
  </section>;
}
