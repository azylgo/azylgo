import type {
  IntakeR1Input,
  IntakeR1Location,
  IntakeR1ProtectionAnswer,
} from "./intake-r1";

export const POST_ONBOARDING_STATE_IDS = [
  "liberty:yes",
  "liberty:no",
  "liberty:unknown",
  "detention:yes",
  "detention:no",
  "detention:unknown",
] as const;

export type PostOnboardingStateId = (typeof POST_ONBOARDING_STATE_IDS)[number];
export type PostOnboardingPriority = "standard" | "attention" | "urgent";
export type PostOnboardingPrimaryTarget = "detention" | "documents" | "life-to-law";
export type PostOnboardingPrimaryAction =
  | "open-detention-safety"
  | "describe-procedure-change"
  | "verify-outside-procedure"
  | "verify-unknown-procedure"
  | "resume-workflow";
export type PostOnboardingReviewBoundary =
  | "no-legal-conclusion"
  | "status-needs-human-review"
  | "detention-needs-legal-review";

export type PostOnboardingPolicy = Readonly<{
  state: PostOnboardingStateId;
  location: IntakeR1Location;
  procedure: IntakeR1ProtectionAnswer;
  priority: PostOnboardingPriority;
  primaryTarget: PostOnboardingPrimaryTarget;
  primaryAction: PostOnboardingPrimaryAction;
  reviewBoundary: PostOnboardingReviewBoundary;
  presentsLegalConclusion: false;
}>;

type BasePolicy = Omit<
  PostOnboardingPolicy,
  "state" | "location" | "procedure" | "primaryAction"
> & Readonly<{ primaryAction: Exclude<PostOnboardingPrimaryAction, "resume-workflow"> }>;

const BASE_POLICY_BY_STATE = {
  "liberty:yes": {
    priority: "standard",
    primaryTarget: "life-to-law",
    primaryAction: "describe-procedure-change",
    reviewBoundary: "no-legal-conclusion",
    presentsLegalConclusion: false,
  },
  "liberty:no": {
    priority: "attention",
    primaryTarget: "documents",
    primaryAction: "verify-outside-procedure",
    reviewBoundary: "status-needs-human-review",
    presentsLegalConclusion: false,
  },
  "liberty:unknown": {
    priority: "attention",
    primaryTarget: "documents",
    primaryAction: "verify-unknown-procedure",
    reviewBoundary: "status-needs-human-review",
    presentsLegalConclusion: false,
  },
  "detention:yes": {
    priority: "urgent",
    primaryTarget: "detention",
    primaryAction: "open-detention-safety",
    reviewBoundary: "detention-needs-legal-review",
    presentsLegalConclusion: false,
  },
  "detention:no": {
    priority: "urgent",
    primaryTarget: "detention",
    primaryAction: "open-detention-safety",
    reviewBoundary: "detention-needs-legal-review",
    presentsLegalConclusion: false,
  },
  "detention:unknown": {
    priority: "urgent",
    primaryTarget: "detention",
    primaryAction: "open-detention-safety",
    reviewBoundary: "detention-needs-legal-review",
    presentsLegalConclusion: false,
  },
} as const satisfies Record<PostOnboardingStateId, BasePolicy>;

function isLocation(value: IntakeR1Input["location"]): value is IntakeR1Location {
  return value === "liberty" || value === "detention";
}

function isProcedure(
  value: IntakeR1Input["protectionAccepted"],
): value is IntakeR1ProtectionAnswer {
  return value === "yes" || value === "no" || value === "unknown";
}

export function getPostOnboardingState(
  input: Pick<IntakeR1Input, "location" | "protectionAccepted">,
): PostOnboardingStateId | null {
  if (!isLocation(input.location) || !isProcedure(input.protectionAccepted)) return null;
  return `${input.location}:${input.protectionAccepted}`;
}

export function resolvePostOnboardingPolicy(
  input: Pick<IntakeR1Input, "location" | "protectionAccepted">,
  context: Readonly<{ activeWorkflowCount: number }> = { activeWorkflowCount: 0 },
): PostOnboardingPolicy | null {
  const state = getPostOnboardingState(input);
  if (!state) return null;
  const [location, procedure] = state.split(":") as [IntakeR1Location, IntakeR1ProtectionAnswer];
  const base = BASE_POLICY_BY_STATE[state];

  // Current detention and an unresolved procedure state keep their safety-
  // first action. Resume changes only the ordinary Life-to-Law entry point.
  if (base.primaryTarget === "life-to-law" && context.activeWorkflowCount > 0) {
    return {
      ...base,
      state,
      location,
      procedure,
      primaryTarget: "life-to-law",
      primaryAction: "resume-workflow",
    };
  }

  return { ...base, state, location, procedure };
}

export const POST_ONBOARDING_POLICY_BY_STATE: Readonly<
  Record<PostOnboardingStateId, BasePolicy>
> = BASE_POLICY_BY_STATE;
