import type { InterviewAnswers, InterviewTemplateKey } from "./interview-catalog";

export type InterviewPlanTask = {
  key: string;
  sourceKey: string;
  dueDate: string | null;
};

export type InterviewWorkPlan = {
  tasks: InterviewPlanTask[];
  requirementKeys: string[];
};

type PlanCondition = {
  answerKey: string;
  values?: readonly string[];
  hasValue?: boolean;
};

type PlanTaskRule = {
  key: string;
  dueDateAnswerKey?: string;
  when?: readonly PlanCondition[];
};

type PlanRequirementRule = {
  key: string;
  when?: readonly PlanCondition[];
};

type PlanDefinition = {
  tasks: readonly PlanTaskRule[];
  requirements: readonly PlanRequirementRule[];
};

const has = (answerKey: string): PlanCondition => ({ answerKey, hasValue: true });
const is = (answerKey: string, ...values: string[]): PlanCondition => ({ answerKey, values });
const task = (key: string, options: Omit<PlanTaskRule, "key"> = {}): PlanTaskRule => ({ key, ...options });
const requirement = (key: string, when?: readonly PlanCondition[]): PlanRequirementRule => ({ key, when });

const PLAN_DEFINITIONS: Record<InterviewTemplateKey, PlanDefinition> = {
  negative_decision: {
    tasks: [
      task("negative.collect_full_decision"),
      task("negative.verify_delivery"),
      task("negative.verify_deadline", { dueDateAnswerKey: "appeal_deadline" }),
      task("negative.review_interpreter", { when: [is("interpreter_problem", "yes")] }),
      task("negative.correct_protocol", { when: [is("protocol_errors", "yes")] }),
      task("negative.prepare_appeal"),
    ],
    requirements: [
      requirement("full_decision"),
      requirement("instruction"),
      requirement("delivery_proof"),
      requirement("interview_protocol"),
      requirement("new_evidence"),
    ],
  },
  detention: {
    tasks: [
      task("detention.collect_orders"),
      task("detention.verify_term", { dueDateAnswerKey: "detention_end_date" }),
      task("detention.assess_release"),
      task("detention.contact_lawyer", { when: [is("lawyer_contact", "no", "unknown")] }),
      task("detention.medical_response", { when: [is("medical_emergency", "yes")] }),
      task("detention.document_food", { when: [is("food_problem", "yes")] }),
      task("detention.protect_from_violence", { when: [is("violence_or_pressure", "yes")] }),
      task("detention.register_asylum_attempts", { when: [is("asylum_intent_reported", "yes")] }),
      task("detention.stop_removal", { dueDateAnswerKey: "removal_date", when: [is("removal_planned", "yes")] }),
    ],
    requirements: [
      requirement("detention_order"),
      requirement("return_decision"),
      requirement("medical_documentation", [has("health_conditions")]),
      requirement("authorization"),
      requirement("interview.detention_conditions_evidence", [is("food_problem", "yes")]),
      requirement("interview.violence_evidence", [is("violence_or_pressure", "yes")]),
      requirement("interview.detention_complaints", [has("complaints_made")]),
    ],
  },
  deportation: {
    tasks: [
      task("deportation.confirm_plan", { dueDateAnswerKey: "removal_date" }),
      task("deportation.collect_decision"),
      task("deportation.urgent_lawyer"),
      task("deportation.preserve_risk_evidence"),
      task("deportation.verify_suspension", { when: [is("court_suspension", "yes")] }),
      task("deportation.medical_response", { when: [is("medical_emergency", "yes")] }),
    ],
    requirements: [
      requirement("return_decision"),
      requirement("delivery_proof"),
      requirement("new_evidence"),
      requirement("interview.court_suspension", [is("court_suspension", "yes")]),
      requirement("medical_documentation", [has("health_conditions")]),
    ],
  },
  asylum_access: {
    tasks: [
      task("asylum.record_attempts"),
      task("asylum.collect_witnesses"),
      task("asylum.urgent_lawyer"),
      task("asylum.confirm_status"),
      task("asylum.stop_removal", { dueDateAnswerKey: "removal_date", when: [is("removal_planned", "yes")] }),
    ],
    requirements: [
      requirement("identity_or_tztc"),
      requirement("interview.asylum_attempt_evidence"),
      requirement("interview.witness_details", [has("witnesses")]),
      requirement("return_decision", [is("return_decision_received", "yes")]),
    ],
  },
  health: {
    tasks: [
      task("health.emergency_response", { when: [is("medical_emergency", "yes")] }),
      task("health.self_harm_protection", { when: [is("self_harm_risk", "yes")] }),
      task("health.record_symptoms"),
      task("health.confirm_medicines"),
      task("health.arrange_contact"),
    ],
    requirements: [
      requirement("medical_documentation"),
      requirement("interview.prescriptions", [has("medicines_needed")]),
      requirement("interview.medical_request_response", [has("medical_help_response")]),
    ],
  },
  safety: {
    tasks: [
      task("safety.check_immediate_risk"),
      task("safety.secure_contact"),
      task("safety.preserve_evidence"),
      task("safety.prepare_plan"),
      task("safety.contact_specialist"),
    ],
    requirements: [
      requirement("interview.safety_evidence"),
      requirement("interview.police_documents", [is("police_contact", "yes")]),
      requirement("medical_documentation"),
    ],
  },
  housing: {
    tasks: [
      task("housing.secure_today", { dueDateAnswerKey: "housing_available_until", when: [is("safe_place_today", "no", "unknown")] }),
      task("housing.confirm_location"),
      task("housing.record_needs"),
      task("housing.contact_accommodation"),
      task("housing.plan_transport", { when: [has("transport_constraints")] }),
    ],
    requirements: [
      requirement("identity_or_tztc"),
      requirement("interview.housing_end_proof", [has("housing_available_until")]),
      requirement("medical_documentation", [has("health_conditions")]),
    ],
  },
  payments: {
    tasks: [
      task("payments.verify_history"),
      task("payments.verify_application"),
      task("payments.collect_correspondence"),
      task("payments.report_address", { when: [is("address_changed", "yes"), is("address_change_reported", "no", "unknown")] }),
      task("payments.prepare_request"),
    ],
    requirements: [
      requirement("tztc"),
      requirement("benefit_decision"),
      requirement("address_confirmation"),
      requirement("authority_correspondence"),
    ],
  },
  documents: {
    tasks: [
      task("documents.identify_route"),
      task("documents.preserve_copy"),
      task("documents.contact_authority"),
      task("documents.verify_status"),
      task("documents.replace_lost", { when: [is("document_lost", "yes")] }),
      task("documents.check_expiry", { dueDateAnswerKey: "document_expiry_date", when: [has("document_expiry_date")] }),
    ],
    requirements: [
      requirement("identity_document"),
      requirement("tztc_or_case_number"),
      requirement("authority_correspondence"),
      requirement("interview.document_copy", [is("document_copy_available", "yes")]),
    ],
  },
  correspondence: {
    tasks: [
      task("correspondence.collect_full_letter"),
      task("correspondence.verify_delivery"),
      task("correspondence.verify_action", { dueDateAnswerKey: "response_deadline" }),
      task("correspondence.prepare_response", { dueDateAnswerKey: "response_deadline" }),
    ],
    requirements: [
      requirement("full_letter"),
      requirement("delivery_proof"),
      requirement("instruction"),
      requirement("interview.correspondence_attachments"),
    ],
  },
  general: {
    tasks: [
      task("general.review_problem"),
      task("general.verify_deadline", { dueDateAnswerKey: "response_deadline", when: [is("deadline_known", "yes")] }),
      task("general.collect_documents"),
      task("general.assign_specialist"),
      task("general.housing_response", { when: [is("housing_risk", "yes")] }),
      task("general.medical_response", { when: [is("medical_emergency", "yes")] }),
      task("general.safety_response", { when: [is("violence_or_pressure", "yes")] }),
    ],
    requirements: [
      requirement("identity_or_tztc"),
      requirement("latest_letters"),
      requirement("interview.other_evidence", [has("documents_available")]),
    ],
  },
};

function matchesConditions(conditions: readonly PlanCondition[] | undefined, answers: InterviewAnswers) {
  if (!conditions?.length) return true;
  return conditions.every((condition) => {
    const value = answers[condition.answerKey]?.trim() ?? "";
    if (condition.hasValue && !value) return false;
    if (condition.values && !condition.values.includes(value)) return false;
    return true;
  });
}

function safePlanDate(value: string | undefined) {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

export function interviewWorkPlan(
  templateKey: InterviewTemplateKey,
  answers: InterviewAnswers,
  urgentSignals: readonly string[],
): InterviewWorkPlan {
  const definition = PLAN_DEFINITIONS[templateKey];
  const taskRules = [
    ...(urgentSignals.length ? [task("common.urgent_response")] : []),
    ...definition.tasks.filter((rule) => matchesConditions(rule.when, answers)),
  ];
  const tasks = taskRules.map((rule) => ({
    key: rule.key,
    sourceKey: `interview.${rule.key}`,
    dueDate: safePlanDate(rule.dueDateAnswerKey ? answers[rule.dueDateAnswerKey] : undefined),
  }));
  const requirementKeys = definition.requirements
    .filter((rule) => matchesConditions(rule.when, answers))
    .map((rule) => rule.key);
  return {
    tasks: [...new Map(tasks.map((item) => [item.sourceKey, item])).values()],
    requirementKeys: [...new Set(requirementKeys)],
  };
}

export function interviewPlanCatalogKeys() {
  return {
    taskKeys: [...new Set(["common.urgent_response", ...Object.values(PLAN_DEFINITIONS).flatMap((definition) => definition.tasks.map((item) => item.key))])],
    requirementKeys: [...new Set(Object.values(PLAN_DEFINITIONS).flatMap((definition) => definition.requirements.map((item) => item.key)))],
    answerKeysByTemplate: Object.fromEntries(Object.entries(PLAN_DEFINITIONS).map(([templateKey, definition]) => [
      templateKey,
      [...new Set([
        ...definition.tasks.flatMap((item) => [item.dueDateAnswerKey, ...(item.when?.map((condition) => condition.answerKey) ?? [])]),
        ...definition.requirements.flatMap((item) => item.when?.map((condition) => condition.answerKey) ?? []),
      ].filter((key): key is string => Boolean(key)))],
    ])),
  };
}

export function isInterviewTaskSourceKey(value: string | null): value is string {
  return Boolean(value?.startsWith("interview."));
}

