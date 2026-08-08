import type { V118Locale } from "../../lib/v118-locale";
import { v122ProtectionInterviewAr } from "./v122-protection-interview-ar";
import { v122ProtectionInterviewFa } from "./v122-protection-interview-fa";
import { v122ProtectionInterviewPl } from "./v122-protection-interview-pl";
import { v122ProtectionInterviewPs } from "./v122-protection-interview-ps";
import { v122ProtectionInterviewRu } from "./v122-protection-interview-ru";
import type { V122ProtectionInterviewMessages } from "./v122-protection-interview-types";
import { v122ProtectionInterviewUk } from "./v122-protection-interview-uk";
import { v122ProtectionInterviewUr } from "./v122-protection-interview-ur";

export type { V122ProtectionInterviewMessages } from "./v122-protection-interview-types";

export const v122ProtectionInterviewLocaleRegistry: Record<V118Locale, V122ProtectionInterviewMessages> = {
  pl: v122ProtectionInterviewPl,
  ru: v122ProtectionInterviewRu,
  uk: v122ProtectionInterviewUk,
  ar: v122ProtectionInterviewAr,
  fa: v122ProtectionInterviewFa,
  ps: v122ProtectionInterviewPs,
  ur: v122ProtectionInterviewUr,
};

export function v122ProtectionInterviewMessages(locale: V118Locale) {
  return v122ProtectionInterviewLocaleRegistry[locale];
}
