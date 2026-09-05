"use client";

import ProfessionalPackageReviewScreen from "../../app/profesjonalista/ProfessionalPackageReviewScreen";
import { useStaffApp } from "./StaffAppContext";

export function StaffPackageReviewScreen({ reviewId }: { reviewId: string }) {
  const { locale } = useStaffApp();
  return (
    <ProfessionalPackageReviewScreen
      locale={locale}
      reviewId={reviewId}
      reviewBasePath="/reviews"
    />
  );
}
