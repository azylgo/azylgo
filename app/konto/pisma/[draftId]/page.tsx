import ApplicantCabinetRoute from "../../CabinetRoute";

export default async function ApplicantDraftPage({ params }: { params: Promise<{ draftId: string }> }) {
  const { draftId } = await params;
  return <ApplicantCabinetRoute segments={["pisma", draftId]} />;
}
