export type AccountModeChoice = "own_case" | "helping";
export type HelpingSubtype = "lawyer" | "representative" | "helper";
export type RegistrationRole = "applicant" | "helper" | "lawyer";
export type RegistrationHelperKind = "not_applicable" | HelpingSubtype;

export type AccountModeConfiguration = Readonly<{
  role: RegistrationRole;
  helperKind: RegistrationHelperKind;
  destination: "/onboarding" | "/konto";
}>;

const OWN_CASE_CONFIGURATION = {
  role: "applicant",
  helperKind: "not_applicable",
  destination: "/onboarding",
} as const satisfies AccountModeConfiguration;

const HELPING_CONFIGURATIONS = {
  lawyer: {
    role: "lawyer",
    helperKind: "lawyer",
    destination: "/konto",
  },
  representative: {
    role: "helper",
    helperKind: "representative",
    destination: "/konto",
  },
  helper: {
    role: "helper",
    helperKind: "helper",
    destination: "/konto",
  },
} as const satisfies Record<HelpingSubtype, AccountModeConfiguration>;

export function accountModeConfiguration(
  mode: AccountModeChoice | "",
  helpingSubtype: HelpingSubtype | "",
): AccountModeConfiguration | null {
  if (mode === "own_case") return OWN_CASE_CONFIGURATION;
  if (mode !== "helping" || !helpingSubtype) return null;
  return HELPING_CONFIGURATIONS[helpingSubtype];
}
