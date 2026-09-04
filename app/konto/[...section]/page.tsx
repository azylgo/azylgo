import ApplicantCabinetRoute from "../CabinetRoute";

export default async function ApplicantSectionPage({ params }: { params: Promise<{ section: string[] }> }) {
  const { section } = await params;
  return <ApplicantCabinetRoute segments={section} />;
}
