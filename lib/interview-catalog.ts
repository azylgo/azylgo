export const INTERVIEW_TEMPLATE_KEYS = [
  "negative_decision",
  "detention",
  "deportation",
  "asylum_access",
  "health",
  "safety",
  "housing",
  "payments",
  "documents",
  "correspondence",
  "general",
] as const;

export type InterviewTemplateKey = typeof INTERVIEW_TEMPLATE_KEYS[number];
export type InterviewQuestionType = "text" | "textarea" | "date" | "select";
export type InterviewAnswers = Record<string, string>;

export type InterviewQuestion = {
  key: string;
  type: InterviewQuestionType;
  required?: boolean;
  optionSet?: "yes_no_unknown" | "delivery" | "procedure" | "frequency";
  maxLength?: number;
  visibleWhen?: { key: string; values: readonly string[] };
  urgentWhen?: readonly string[];
};

export type InterviewSection = {
  key: string;
  questions: readonly InterviewQuestion[];
};

export type InterviewDefinition = {
  key: InterviewTemplateKey;
  version: number;
  sections: readonly InterviewSection[];
  nextStepKeys: readonly string[];
};

type CaseInterviewContext = {
  problemKey: string | null;
  caseType: string;
  currentLocation: "unknown" | "at_liberty" | "detained";
  protectionStatus: "unknown" | "in_procedure" | "not_in_procedure";
};

const yesNo = (key: string, required = false, urgentWhen?: readonly string[]): InterviewQuestion => ({
  key,
  type: "select",
  optionSet: "yes_no_unknown",
  required,
  urgentWhen,
});

const text = (key: string, required = false, maxLength = 300): InterviewQuestion => ({ key, type: "text", required, maxLength });
const long = (key: string, required = false, maxLength = 3000): InterviewQuestion => ({ key, type: "textarea", required, maxLength });
const date = (key: string, required = false): InterviewQuestion => ({ key, type: "date", required });
const when = (question: InterviewQuestion, key: string, ...values: string[]): InterviewQuestion => ({ ...question, visibleWhen: { key, values } });

const commonImmediate: InterviewSection = {
  key: "immediate",
  questions: [
    yesNo("danger_now", true, ["yes"]),
    yesNo("safe_contact", true, ["no"]),
    text("preferred_language", true, 120),
    text("contact_details", false, 300),
  ],
};

const commonEvidence: InterviewSection = {
  key: "evidence_support",
  questions: [
    long("documents_available", false),
    long("new_evidence", false),
    text("lawyer_or_helper", false, 300),
    long("help_needed", true),
  ],
};

const protectionStory: InterviewSection = {
  key: "protection_story",
  questions: [
    long("return_risk", true),
    long("persecution_events", true),
    long("actors_of_harm", false),
    long("state_protection", false),
    long("family_risk", false),
    long("events_after_departure", false),
  ],
};

const DEFINITIONS: Record<InterviewTemplateKey, InterviewDefinition> = {
  negative_decision: {
    key: "negative_decision",
    version: 1,
    sections: [
      commonImmediate,
      {
        key: "decision_delivery",
        questions: [
          yesNo("decision_received", true),
          date("decision_date"),
          date("delivery_date"),
          { key: "delivery_method", type: "select", optionSet: "delivery" },
          yesNo("has_envelope"),
          yesNo("has_all_pages"),
          yesNo("has_instruction"),
          text("decision_authority", false, 200),
          text("decision_case_number", false, 120),
          date("appeal_deadline"),
        ],
      },
      {
        key: "previous_procedure",
        questions: [
          date("interview_date"),
          text("interview_language", false, 120),
          yesNo("interpreter_problem"),
          when(long("interpreter_problem_details", true), "interpreter_problem", "yes"),
          yesNo("protocol_errors"),
          when(long("protocol_error_details", true), "protocol_errors", "yes"),
          long("evidence_previously_submitted", false),
          long("facts_not_considered", false),
          long("credibility_findings", false),
          long("contradictions_explanation", false),
        ],
      },
      protectionStory,
      commonEvidence,
    ],
    nextStepKeys: ["verify_deadline", "collect_full_decision", "lawyer_review", "prepare_appeal_record"],
  },
  detention: {
    key: "detention",
    version: 1,
    sections: [
      commonImmediate,
      {
        key: "detention_legal",
        questions: [
          date("detained_since"),
          text("detention_place", true, 200),
          yesNo("detention_order_received"),
          date("last_court_decision_date"),
          date("detention_end_date"),
          yesNo("detention_appeal_filed"),
          long("detention_reasons", false),
          yesNo("lawyer_contact"),
        ],
      },
      {
        key: "detention_conditions",
        questions: [
          yesNo("medical_emergency", true, ["yes"]),
          long("health_conditions", false),
          long("medicines_needed", false),
          yesNo("food_problem"),
          when(long("food_problem_details", true), "food_problem", "yes"),
          yesNo("violence_or_pressure", false, ["yes"]),
          when(long("violence_details", true), "violence_or_pressure", "yes"),
          yesNo("phone_access"),
          long("complaints_made", false),
        ],
      },
      {
        key: "asylum_return",
        questions: [
          { key: "procedure_now", type: "select", optionSet: "procedure", required: true },
          yesNo("asylum_intent_reported"),
          when(long("asylum_attempts", true), "asylum_intent_reported", "yes"),
          yesNo("return_decision_received"),
          yesNo("removal_planned", true, ["yes"]),
          when(date("removal_date"), "removal_planned", "yes"),
          long("return_risk", true),
          long("vulnerabilities", false),
        ],
      },
      commonEvidence,
    ],
    nextStepKeys: ["collect_detention_orders", "verify_detention_term", "assess_release", "document_conditions"],
  },
  deportation: {
    key: "deportation",
    version: 1,
    sections: [
      commonImmediate,
      {
        key: "removal",
        questions: [
          yesNo("return_decision_received", true),
          text("return_decision_authority", false, 200),
          date("return_decision_date"),
          date("return_delivery_date"),
          yesNo("removal_planned", true, ["yes"]),
          when(date("removal_date"), "removal_planned", "yes"),
          when(text("removal_destination", true, 160), "removal_planned", "yes"),
          yesNo("court_suspension"),
          yesNo("lawyer_contact"),
        ],
      },
      protectionStory,
      {
        key: "health_vulnerability",
        questions: [
          yesNo("medical_emergency", true, ["yes"]),
          long("health_conditions", false),
          long("vulnerabilities", false),
          long("family_separation_risk", false),
        ],
      },
      commonEvidence,
    ],
    nextStepKeys: ["confirm_removal_plan", "collect_return_decision", "urgent_lawyer", "preserve_non_refoulement_evidence"],
  },
  asylum_access: {
    key: "asylum_access",
    version: 1,
    sections: [
      commonImmediate,
      {
        key: "asylum_attempts",
        questions: [
          yesNo("asylum_intent_reported", true),
          date("first_asylum_attempt_date"),
          long("asylum_attempts", true),
          text("asylum_attempt_place", false, 200),
          long("official_response", false),
          long("witnesses", false),
          yesNo("written_confirmation"),
        ],
      },
      {
        key: "current_procedure",
        questions: [
          { key: "procedure_now", type: "select", optionSet: "procedure", required: true },
          yesNo("return_decision_received"),
          yesNo("removal_planned", true, ["yes"]),
          when(date("removal_date"), "removal_planned", "yes"),
          long("return_risk", true),
          long("barriers_to_application", false),
        ],
      },
      commonEvidence,
    ],
    nextStepKeys: ["record_every_attempt", "collect_witnesses", "urgent_lawyer", "confirm_procedure_status"],
  },
  health: {
    key: "health",
    version: 1,
    sections: [
      {
        key: "immediate_health",
        questions: [
          yesNo("medical_emergency", true, ["yes"]),
          yesNo("self_harm_risk", true, ["yes"]),
          yesNo("safe_contact", true, ["no"]),
          text("preferred_language", true, 120),
        ],
      },
      {
        key: "health_details",
        questions: [
          long("health_symptoms", true),
          date("symptoms_started"),
          long("diagnoses", false),
          long("medicines_needed", false),
          long("allergies", false),
          yesNo("medical_documents"),
        ],
      },
      {
        key: "access_barriers",
        questions: [
          long("medical_help_requested", false),
          long("medical_help_response", false),
          long("access_barriers", false),
          text("clinic_or_doctor", false, 240),
        ],
      },
      commonEvidence,
    ],
    nextStepKeys: ["emergency_help_if_needed", "collect_medical_records", "confirm_medicines", "arrange_medical_contact"],
  },
  safety: {
    key: "safety",
    version: 1,
    sections: [
      {
        key: "immediate_safety",
        questions: [
          yesNo("violence_now", true, ["yes"]),
          yesNo("safe_place_today", true, ["no"]),
          yesNo("safe_contact", true, ["no"]),
          text("preferred_language", true, 120),
        ],
      },
      {
        key: "incident_details",
        questions: [
          long("violence_details", true),
          date("last_incident_date"),
          long("actors_of_harm", false),
          long("witnesses", false),
          long("evidence_available", false),
          yesNo("police_contact"),
          long("police_response", false),
        ],
      },
      {
        key: "safe_plan",
        questions: [
          text("current_place", false, 240),
          text("trusted_contact", false, 240),
          long("safety_needs", true),
          long("children_or_dependants", false),
        ],
      },
      commonEvidence,
    ],
    nextStepKeys: ["emergency_help_if_needed", "secure_safe_contact", "preserve_evidence", "specialist_support"],
  },
  housing: {
    key: "housing",
    version: 1,
    sections: [
      {
        key: "immediate_housing",
        questions: [
          yesNo("safe_place_today", true, ["no"]),
          date("housing_available_until"),
          text("preferred_language", true, 120),
          text("current_city", true, 160),
        ],
      },
      {
        key: "housing_details",
        questions: [
          long("housing_problem_details", true),
          long("housing_search_done", false),
          long("available_money", false),
          long("transport_constraints", false),
        ],
      },
      {
        key: "vulnerabilities",
        questions: [
          long("children_or_dependants", false),
          long("health_conditions", false),
          long("accessibility_needs", false),
          yesNo("violence_or_pressure", false, ["yes"]),
          when(long("violence_details", true), "violence_or_pressure", "yes"),
        ],
      },
      commonEvidence,
    ],
    nextStepKeys: ["secure_tonight", "confirm_household_needs", "contact_accommodation", "plan_transport"],
  },
  payments: {
    key: "payments",
    version: 1,
    sections: [
      commonImmediate,
      {
        key: "payment_history",
        questions: [
          yesNo("benefit_application_filed", true),
          date("benefit_application_date"),
          date("last_payment_date"),
          long("payment_history_details", true),
          yesNo("benefit_letter_received"),
        ],
      },
      {
        key: "address_correspondence",
        questions: [
          yesNo("address_changed", true),
          when(date("address_change_date"), "address_changed", "yes"),
          when(yesNo("address_change_reported", true), "address_changed", "yes"),
          long("current_correspondence_status", false),
          text("bank_or_payment_method", false, 200),
        ],
      },
      commonEvidence,
    ],
    nextStepKeys: ["verify_benefit_application", "verify_registered_address", "collect_payment_letters", "prepare_payment_request"],
  },
  documents: {
    key: "documents",
    version: 1,
    sections: [
      commonImmediate,
      {
        key: "document_details",
        questions: [
          text("document_type", true, 180),
          yesNo("document_lost"),
          date("document_expiry_date"),
          date("document_problem_date"),
          long("document_problem_details", true),
          yesNo("document_copy_available"),
        ],
      },
      {
        key: "procedure_history",
        questions: [
          { key: "procedure_now", type: "select", optionSet: "procedure", required: true },
          text("responsible_authority", false, 200),
          text("procedure_case_number", false, 120),
          long("previous_requests", false),
          long("official_response", false),
        ],
      },
      commonEvidence,
    ],
    nextStepKeys: ["identify_document_route", "preserve_document_copy", "contact_responsible_authority", "verify_procedure_status"],
  },
  correspondence: {
    key: "correspondence",
    version: 1,
    sections: [
      commonImmediate,
      {
        key: "letter_details",
        questions: [
          yesNo("letter_received", true),
          date("letter_date"),
          date("delivery_date"),
          { key: "delivery_method", type: "select", optionSet: "delivery" },
          yesNo("has_envelope"),
          yesNo("has_all_pages"),
          yesNo("has_instruction"),
          text("responsible_authority", false, 200),
          text("procedure_case_number", false, 120),
          long("letter_requested_action", true),
          date("response_deadline"),
        ],
      },
      commonEvidence,
    ],
    nextStepKeys: ["collect_full_letter", "verify_response_deadline", "identify_required_action", "prepare_correspondence"],
  },
  general: {
    key: "general",
    version: 1,
    sections: [
      commonImmediate,
      {
        key: "problem_details",
        questions: [
          long("problem_description", true),
          date("problem_started_date"),
          long("people_or_institutions", false),
          long("actions_already_taken", false),
          long("official_response", false),
        ],
      },
      {
        key: "related_risks",
        questions: [
          yesNo("deadline_known"),
          when(date("response_deadline"), "deadline_known", "yes"),
          yesNo("housing_risk", false, ["yes"]),
          yesNo("medical_emergency", false, ["yes"]),
          yesNo("violence_or_pressure", false, ["yes"]),
          long("other_connected_problems", false),
        ],
      },
      commonEvidence,
    ],
    nextStepKeys: ["review_problem", "verify_deadlines", "collect_key_documents", "assign_specialist"],
  },
};

export function interviewDefinition(key: InterviewTemplateKey) {
  return DEFINITIONS[key];
}

export function interviewTemplateForCase(context: CaseInterviewContext): InterviewTemplateKey {
  const { problemKey, caseType } = context;
  if (problemKey === "deportation_risk") return "deportation";
  if (problemKey === "asylum_application_not_accepted") return "asylum_access";
  if (problemKey === "detention_legal" || problemKey === "detention_conditions") return "detention";
  if (problemKey === "negative_decision" || caseType === "negative_decision") return "negative_decision";
  if (problemKey === "urgent_health" || problemKey === "health_care" || caseType === "health") return "health";
  if (problemKey === "violence_or_safety" || caseType === "safety") return "safety";
  if (problemKey === "no_safe_place_today" || problemKey === "housing_problem" || caseType === "housing") return "housing";
  if (problemKey === "payments_missing" || caseType === "payments") return "payments";
  if (["lost_or_expiring_documents", "no_procedure_response"].includes(problemKey ?? "") || caseType === "documents") return "documents";
  if (["decision_or_letter", "address_change", "send_letter"].includes(problemKey ?? "") || caseType === "correspondence") return "correspondence";
  if (caseType === "detention") return context.protectionStatus === "not_in_procedure" ? "asylum_access" : "detention";
  return "general";
}

export function questionMap(definition: InterviewDefinition) {
  return new Map(definition.sections.flatMap((section) => section.questions.map((question) => [question.key, question] as const)));
}

export function isInterviewQuestionVisible(question: InterviewQuestion, answers: InterviewAnswers) {
  if (!question.visibleWhen) return true;
  return question.visibleWhen.values.includes(answers[question.visibleWhen.key] ?? "");
}

export function visibleInterviewQuestions(section: InterviewSection, answers: InterviewAnswers) {
  return section.questions.filter((question) => isInterviewQuestionVisible(question, answers));
}

export function missingInterviewAnswers(definition: InterviewDefinition, answers: InterviewAnswers) {
  return definition.sections.flatMap((section) => visibleInterviewQuestions(section, answers))
    .filter((question) => question.required && !answers[question.key]?.trim())
    .map((question) => question.key);
}

export function urgentInterviewSignals(definition: InterviewDefinition, answers: InterviewAnswers) {
  return definition.sections.flatMap((section) => visibleInterviewQuestions(section, answers))
    .filter((question) => question.urgentWhen?.includes(answers[question.key] ?? ""))
    .map((question) => question.key);
}

export function pruneHiddenInterviewAnswers(definition: InterviewDefinition, answers: InterviewAnswers) {
  const questions = questionMap(definition);
  return Object.fromEntries(Object.entries(answers).filter(([key]) => {
    const question = questions.get(key);
    return question && isInterviewQuestionVisible(question, answers);
  }));
}

