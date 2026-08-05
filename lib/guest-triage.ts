export const GUEST_SAFETY_KEYS = [
  "immediateDanger",
  "removalSoon",
  "deadlineSoon",
  "safeTonight",
  "essentials",
] as const;

export type GuestSafetyKey = (typeof GUEST_SAFETY_KEYS)[number];
export type GuestSafetyAnswer = "yes" | "no" | "unknown" | "preferNot";
export type GuestSafetyAnswers = Partial<Record<GuestSafetyKey, GuestSafetyAnswer>>;
export type GuestSafetyLevel = "critical" | "urgent" | "clear";
export type GuestSafetyActionKey = "callEmergency" | "contactLegalHelp" | "contactSocialHelp" | "continueDiagnosis";
export type GuestSafetySignalKey =
  | "immediateDanger"
  | "uncertainDanger"
  | "removalSoon"
  | "uncertainRemoval"
  | "deadlineSoon"
  | "uncertainDeadline"
  | "noSafeSleep"
  | "uncertainSleep"
  | "essentialsMissing"
  | "uncertainEssentials"
  | "none";
export type NavigatorSourceId =
  | "emergency112"
  | "freeLegalHelp"
  | "udscDecision"
  | "udscLegalAid"
  | "udscRights"
  | "socialAssistance"
  | "udscSocialSupport";

export type GuestSafetyResult = {
  level: GuestSafetyLevel;
  signals: GuestSafetySignalKey[];
  primaryAction: GuestSafetyActionKey;
  sourceIds: NavigatorSourceId[];
};

const LEGAL_SIGNALS = new Set<GuestSafetySignalKey>([
  "removalSoon",
  "uncertainRemoval",
  "deadlineSoon",
  "uncertainDeadline",
]);

const SOCIAL_SIGNALS = new Set<GuestSafetySignalKey>([
  "noSafeSleep",
  "uncertainSleep",
  "essentialsMissing",
  "uncertainEssentials",
]);

export function evaluateGuestSafety(answers: GuestSafetyAnswers): GuestSafetyResult {
  if (answers.immediateDanger === "yes") {
    return {
      level: "critical",
      signals: ["immediateDanger"],
      primaryAction: "callEmergency",
      sourceIds: ["emergency112"],
    };
  }

  const signals: GuestSafetySignalKey[] = [];
  if (answers.immediateDanger === "preferNot") signals.push("uncertainDanger");
  if (answers.removalSoon === "yes") signals.push("removalSoon");
  if (answers.removalSoon === "unknown") signals.push("uncertainRemoval");
  if (answers.deadlineSoon === "yes") signals.push("deadlineSoon");
  if (answers.deadlineSoon === "unknown") signals.push("uncertainDeadline");
  if (answers.safeTonight === "no") signals.push("noSafeSleep");
  if (answers.safeTonight === "unknown") signals.push("uncertainSleep");
  if (answers.essentials === "no") signals.push("essentialsMissing");
  if (answers.essentials === "unknown") signals.push("uncertainEssentials");

  if (signals.length === 0) {
    return {
      level: "clear",
      signals: ["none"],
      primaryAction: "continueDiagnosis",
      sourceIds: [],
    };
  }

  const hasLegalSignal = signals.some((signal) => LEGAL_SIGNALS.has(signal));
  const hasSocialSignal = signals.some((signal) => SOCIAL_SIGNALS.has(signal));
  const sourceIds: NavigatorSourceId[] = [];

  if (signals.includes("uncertainDanger")) sourceIds.push("emergency112");
  if (hasLegalSignal) sourceIds.push("udscLegalAid", "freeLegalHelp");
  if (hasSocialSignal) sourceIds.push("socialAssistance", "udscSocialSupport");

  const primaryAction: GuestSafetyActionKey = signals.includes("uncertainDanger")
    ? "callEmergency"
    : signals.includes("removalSoon")
      ? "contactLegalHelp"
      : signals.includes("noSafeSleep")
        ? "contactSocialHelp"
        : signals.includes("deadlineSoon")
          ? "contactLegalHelp"
          : signals.includes("essentialsMissing")
            ? "contactSocialHelp"
            : hasLegalSignal
              ? "contactLegalHelp"
              : "contactSocialHelp";

  return {
    level: "urgent",
    signals,
    primaryAction,
    sourceIds,
  };
}

export const ISSUE_SOURCE_IDS = {
  money: ["udscSocialSupport"],
  decision: ["udscDecision", "udscLegalAid"],
  detention: ["udscRights", "emergency112"],
  complex: ["socialAssistance", "freeLegalHelp"],
} as const satisfies Record<string, readonly NavigatorSourceId[]>;
