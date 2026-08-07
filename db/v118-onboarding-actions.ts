import type { PortalUser } from "../lib/portal-auth";
import type { V118OnboardingInput } from "../lib/v118-case-reconstruction";
import { syncV118ActionCandidates } from "./v118-actions";
import { saveV118OnboardingWithHistory } from "./v118-onboarding";

export async function saveV118OnboardingWithActions(
  user: PortalUser,
  input: V118OnboardingInput,
  complete: boolean,
) {
  const state = await saveV118OnboardingWithHistory(user, input, complete);
  if (state.profileId && state.onboarding) {
    await syncV118ActionCandidates(user, state.profileId, state.onboarding);
  }
  return state;
}
