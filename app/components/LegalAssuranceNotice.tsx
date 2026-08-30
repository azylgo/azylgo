import { legalAssurancePl } from "../content/legal-assurance-pl";
import { humanReviewPolicy, LEGAL_SOURCES, type HumanReviewPolicyId } from "../../lib/legal-assurance";

export function LegalAssuranceNotice({ policyId }: { policyId: HumanReviewPolicyId }) {
  const policy = humanReviewPolicy(policyId);
  const reviewedAt = policy.sourceIds
    .map((sourceId) => LEGAL_SOURCES[sourceId].reviewedAt)
    .sort()
    .at(0);

  const c = legalAssurancePl.notice;

  return <section className={`legal-assurance-notice ${policy.level}`} aria-label={c.ariaLabel} lang="pl">
    <span className="legal-assurance-status">{policy.level === "required" ? c.status.required : c.status.beforeSending}</span>
    <h2>{policy.title}</h2>
    <p>{policy.instruction}</p>
    <small>{c.sourcesChecked} {reviewedAt}</small>
  </section>;
}
