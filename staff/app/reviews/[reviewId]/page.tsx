import { StaffPackageReviewScreen } from "../../../components/StaffPackageReviewScreen";

export default async function StaffPackageReviewPage({
  params,
}: {
  params: Promise<{ reviewId: string }>;
}) {
  const { reviewId } = await params;
  return <StaffPackageReviewScreen reviewId={reviewId} />;
}
