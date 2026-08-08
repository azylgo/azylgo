import type { V122ProtectionInterviewStep } from "../../lib/v122-protection-interview";
import type { V118Locale } from "../../lib/v118-locale";

type ChoiceCopy = { readonly title: string; readonly text: string };
type StepCopy = {
  readonly title: string;
  readonly lead: string;
  readonly placeholder?: string;
  readonly hint?: string;
  readonly options?: Readonly<Record<string, ChoiceCopy>>;
};

export type V122ProtectionInterviewMessages = {
  readonly languageLabel: string;
  readonly eyebrow: string;
  readonly title: string;
  readonly lead: string;
  readonly honestyTitle: string;
  readonly honestyText: string;
  readonly privacyTitle: string;
  readonly privacyText: string;
  readonly progress: string;
  readonly back: string;
  readonly next: string;
  readonly skip: string;
  readonly edit: string;
  readonly saving: string;
  readonly saved: string;
  readonly saveFailed: string;
  readonly restored: string;
  readonly optional: string;
  readonly urgentTitle: string;
  readonly urgentText: string;
  readonly urgentAction: string;
  readonly summaryTitle: string;
  readonly summaryLead: string;
  readonly missingTitle: string;
  readonly noMissing: string;
  readonly complete: string;
  readonly completedTitle: string;
  readonly completedLead: string;
  readonly openCase: string;
  readonly returnAccount: string;
  readonly workspace: {
    readonly title: string;
    readonly text: string;
    readonly action: string;
  };
  readonly steps: Readonly<Record<V122ProtectionInterviewStep, StepCopy>>;
};
