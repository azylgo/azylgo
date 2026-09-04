import ProfessionalRoute from "../ProfessionalRoute";

export default async function ProfessionalSectionPage({ params }: { params: Promise<{ section: string[] }> }) {
  const { section } = await params;
  return <ProfessionalRoute segments={section} />;
}
