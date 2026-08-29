export const INTAKE_R1_SCHEMA_VERSION = 1 as const;

export const INTAKE_R1_STEPS = [
  "location", "housing", "protection", "return_decision", "identity_method",
  "identity", "citizenship", "phone", "summary", "documents",
] as const;
export const INTAKE_R1_LOCATIONS = ["liberty", "detention"] as const;
export const INTAKE_R1_HOUSING_VALUES = [
  "open_centre", "private_accommodation", "no_stable_housing",
] as const;
export const INTAKE_R1_PROTECTION_ANSWERS = ["yes", "no", "unknown"] as const;
export const INTAKE_R1_RETURN_DECISIONS = ["yes", "no", "unknown"] as const;
export const INTAKE_R1_IDENTITY_METHODS = ["manual", "photo", "no_tztc"] as const;

export type IntakeR1Step = (typeof INTAKE_R1_STEPS)[number];
export type IntakeR1Location = (typeof INTAKE_R1_LOCATIONS)[number];
export type IntakeR1Housing = (typeof INTAKE_R1_HOUSING_VALUES)[number];
export type IntakeR1ProtectionAnswer = (typeof INTAKE_R1_PROTECTION_ANSWERS)[number];
export type IntakeR1ReturnDecision = (typeof INTAKE_R1_RETURN_DECISIONS)[number];
export type IntakeR1IdentityMethod = (typeof INTAKE_R1_IDENTITY_METHODS)[number];
export type IntakeR1Status = "draft" | "documents";

export type IntakeR1SituationCorrection = {
  mutationId: string;
  location: IntakeR1Location;
  protectionAccepted: IntakeR1ProtectionAnswer;
};

export type IntakeR1Input = {
  location: IntakeR1Location | null;
  housing: IntakeR1Housing | null;
  // Kept as `protectionAccepted` in the v1 wire contract so an
  // in-flight pre-v1 client can still finish safely. The value now describes
  // the independent current-procedure axis: yes / no / unknown.
  protectionAccepted: IntakeR1ProtectionAnswer | null;
  returnDecision: IntakeR1ReturnDecision | null;
  identityMethod: IntakeR1IdentityMethod | null;
  givenNames: string;
  familyName: string;
  birthDate: string;
  tztcNumber: string;
  tztcIssuedAt: string;
  tztcExpiresAt: string;
  citizenships: string[];
  stateless: boolean;
  phone: string;
};

export type IntakeR1ValidationIssue = { field: string; code: string; step: IntakeR1Step };
export type IntakeR1Validation = {
  complete: boolean;
  nextStep: IntakeR1Step;
  issues: IntakeR1ValidationIssue[];
};
export type IntakeR1Summary = IntakeR1Input;
export type IntakeR1State = {
  schemaVersion: typeof INTAKE_R1_SCHEMA_VERSION;
  version: number;
  status: IntakeR1Status;
  currentStep: IntakeR1Step;
  input: IntakeR1Input;
  summary: IntakeR1Summary;
  validation: IntakeR1Validation;
  updatedAt: string;
  submittedAt: string | null;
  legacyImported: boolean;
};

export class IntakeR1DomainError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = "IntakeR1DomainError";
  }
}

const COUNTRY_CODES = `
AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ
BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ
CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ
DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR
GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY
HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP
KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY
MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ
NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY
QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ
TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ
VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW
`.trim().split(/\s+/);
export const INTAKE_R1_COUNTRY_CODES: readonly string[] = Object.freeze(COUNTRY_CODES);
export const INTAKE_R1_MAX_CITIZENSHIPS = 16;
const COUNTRY_CODE_SET = new Set(INTAKE_R1_COUNTRY_CODES);
const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F-\u009F]/g;
const E164_PHONE = /^\+[1-9]\d{6,14}$/;
const MUTATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isOneOf<T extends readonly string[]>(values: T, value: unknown): value is T[number] {
  return typeof value === "string" && values.includes(value as T[number]);
}
function cleanText(value: unknown, maxLength: number, field: string) {
  if (value === null || value === undefined) return "";
  if (typeof value !== "string") throw new IntakeR1DomainError("INVALID_INPUT", `${field} must be a string.`);
  return value.normalize("NFC").replace(CONTROL_CHARACTERS, "").trim().slice(0, maxLength);
}
function nullableEnum<T extends readonly string[]>(values: T, value: unknown, field: string): T[number] | null {
  if (value === null || value === undefined || value === "") return null;
  if (!isOneOf(values, value)) throw new IntakeR1DomainError("INVALID_INPUT", `${field} has an unsupported value.`);
  return value;
}
export function isIntakeR1Step(value: unknown): value is IntakeR1Step {
  return isOneOf(INTAKE_R1_STEPS, value);
}
export function isIntakeR1CountryCode(value: unknown): value is string {
  return typeof value === "string" && COUNTRY_CODE_SET.has(value.toUpperCase());
}

export function parseIntakeR1SituationCorrection(
  value: unknown,
): IntakeR1SituationCorrection {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new IntakeR1DomainError("INVALID_INPUT", "The correction must be an object.");
  }
  const input = value as Record<string, unknown>;
  const allowed = new Set([
    "action",
    "expectedVersion",
    "mutationId",
    "location",
    "protectionAccepted",
  ]);
  if (Object.keys(input).some((key) => !allowed.has(key))) {
    throw new IntakeR1DomainError(
      "INVALID_INPUT",
      "Only the current location and protection procedure may be corrected here.",
    );
  }
  if (typeof input.mutationId !== "string" || !MUTATION_ID.test(input.mutationId)) {
    throw new IntakeR1DomainError("INVALID_INPUT", "mutationId must be a UUID.");
  }
  if (!isOneOf(INTAKE_R1_LOCATIONS, input.location)) {
    throw new IntakeR1DomainError("INVALID_INPUT", "location has an unsupported value.");
  }
  if (!isOneOf(INTAKE_R1_PROTECTION_ANSWERS, input.protectionAccepted)) {
    throw new IntakeR1DomainError(
      "INVALID_INPUT",
      "protectionAccepted has an unsupported value.",
    );
  }
  return {
    mutationId: input.mutationId.toLowerCase(),
    location: input.location,
    protectionAccepted: input.protectionAccepted,
  };
}

export function emptyIntakeR1Input(): IntakeR1Input {
  return {
    location: null, housing: null, protectionAccepted: null, returnDecision: null,
    identityMethod: null, givenNames: "", familyName: "", birthDate: "",
    tztcNumber: "", tztcIssuedAt: "", tztcExpiresAt: "", citizenships: [],
    stateless: false, phone: "",
  };
}

export function intakeInputAfterRemoteSave(
  currentInput: IntakeR1Input,
  confirmedInput: IntakeR1Input,
  preserveLocalInput: boolean,
) {
  return preserveLocalInput ? currentInput : confirmedInput;
}

export function intakeStepAfterFailedSave(
  currentStep: IntakeR1Step,
  attemptedStep: IntakeR1Step,
  previousStep: IntakeR1Step,
) {
  return currentStep === attemptedStep ? previousStep : currentStep;
}

export function normalizeIntakeR1Input(value: IntakeR1Input): IntakeR1Input {
  const normalized: IntakeR1Input = {
    ...value,
    givenNames: cleanText(value.givenNames, 160, "givenNames"),
    familyName: cleanText(value.familyName, 160, "familyName"),
    birthDate: cleanText(value.birthDate, 10, "birthDate"),
    tztcNumber: cleanText(value.tztcNumber, 80, "tztcNumber"),
    tztcIssuedAt: cleanText(value.tztcIssuedAt, 10, "tztcIssuedAt"),
    tztcExpiresAt: cleanText(value.tztcExpiresAt, 10, "tztcExpiresAt"),
    citizenships: value.stateless ? [] : [...new Set(value.citizenships.map((code) => code.toUpperCase()))],
    phone: cleanText(value.phone, 24, "phone").replace(/[\s()-]/g, ""),
  };
  if (normalized.location !== "liberty") normalized.housing = null;
  if (normalized.location === "detention") {
    normalized.identityMethod = "manual";
    normalized.tztcNumber = "";
    normalized.tztcIssuedAt = "";
    normalized.tztcExpiresAt = "";
  } else if (normalized.identityMethod === "no_tztc") {
    normalized.tztcNumber = "";
    normalized.tztcIssuedAt = "";
    normalized.tztcExpiresAt = "";
  }
  return normalized;
}

export function parseIntakeR1Input(value: unknown): IntakeR1Input {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new IntakeR1DomainError("INVALID_INPUT", "The intake input must be an object.");
  }
  const input = value as Record<string, unknown>;
  const rawCitizenships = input.citizenships ?? [];
  if (!Array.isArray(rawCitizenships) || rawCitizenships.length > INTAKE_R1_MAX_CITIZENSHIPS) {
    throw new IntakeR1DomainError("INVALID_INPUT", "citizenships must be a bounded list.");
  }
  const citizenships = rawCitizenships.map((rawCode) => {
    if (typeof rawCode !== "string" || !isIntakeR1CountryCode(rawCode)) {
      throw new IntakeR1DomainError("INVALID_INPUT", "citizenships contains an unsupported country code.");
    }
    return rawCode.toUpperCase();
  });
  if (input.stateless !== undefined && typeof input.stateless !== "boolean") {
    throw new IntakeR1DomainError("INVALID_INPUT", "stateless must be a boolean.");
  }
  return normalizeIntakeR1Input({
    location: nullableEnum(INTAKE_R1_LOCATIONS, input.location, "location"),
    housing: nullableEnum(INTAKE_R1_HOUSING_VALUES, input.housing, "housing"),
    protectionAccepted: nullableEnum(INTAKE_R1_PROTECTION_ANSWERS, input.protectionAccepted, "protectionAccepted"),
    returnDecision: nullableEnum(INTAKE_R1_RETURN_DECISIONS, input.returnDecision, "returnDecision"),
    identityMethod: nullableEnum(INTAKE_R1_IDENTITY_METHODS, input.identityMethod, "identityMethod"),
    givenNames: cleanText(input.givenNames, 160, "givenNames"),
    familyName: cleanText(input.familyName, 160, "familyName"),
    birthDate: cleanText(input.birthDate, 10, "birthDate"),
    tztcNumber: cleanText(input.tztcNumber, 80, "tztcNumber"),
    tztcIssuedAt: cleanText(input.tztcIssuedAt, 10, "tztcIssuedAt"),
    tztcExpiresAt: cleanText(input.tztcExpiresAt, 10, "tztcExpiresAt"),
    citizenships,
    stateless: input.stateless === true,
    phone: cleanText(input.phone, 24, "phone"),
  });
}

function calendarDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (year < 1900 || year > 2200
    || date.getUTCFullYear() !== year
    || date.getUTCMonth() !== month - 1
    || date.getUTCDate() !== day) return null;
  return date;
}
function issue(issues: IntakeR1ValidationIssue[], field: string, code: string, step: IntakeR1Step) {
  issues.push({ field, code, step });
}

export function validateIntakeR1(rawInput: IntakeR1Input, now = new Date()): IntakeR1Validation {
  const input = normalizeIntakeR1Input(rawInput);
  const issues: IntakeR1ValidationIssue[] = [];
  if (!input.location) issue(issues, "location", "REQUIRED_LOCATION", "location");
  if (input.location === "liberty" && !input.housing) issue(issues, "housing", "REQUIRED_HOUSING", "housing");
  if (!input.protectionAccepted) issue(issues, "protectionAccepted", "REQUIRED_PROTECTION_ACCEPTED", "protection");
  if (!input.returnDecision) issue(issues, "returnDecision", "REQUIRED_RETURN_DECISION", "return_decision");
  if (!input.identityMethod) issue(issues, "identityMethod", "REQUIRED_IDENTITY_METHOD", "identity_method");
  if (!input.givenNames) issue(issues, "givenNames", "REQUIRED_GIVEN_NAMES", "identity");
  if (!input.familyName) issue(issues, "familyName", "REQUIRED_FAMILY_NAME", "identity");

  const birthDate = calendarDate(input.birthDate);
  if (!input.birthDate) {
    issue(issues, "birthDate", "REQUIRED_BIRTH_DATE", "identity");
  } else {
    const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    if (!birthDate || birthDate.getTime() > today) issue(issues, "birthDate", "INVALID_BIRTH_DATE", "identity");
  }

  const needsTztc = input.location === "liberty"
    && (input.identityMethod === "manual" || input.identityMethod === "photo");
  if (needsTztc) {
    if (!input.tztcNumber) issue(issues, "tztcNumber", "REQUIRED_TZTC_NUMBER", "identity");
    const issuedAt = calendarDate(input.tztcIssuedAt);
    const expiresAt = calendarDate(input.tztcExpiresAt);
    if (!input.tztcIssuedAt) issue(issues, "tztcIssuedAt", "REQUIRED_TZTC_ISSUED_AT", "identity");
    else if (!issuedAt) issue(issues, "tztcIssuedAt", "INVALID_TZTC_ISSUED_AT", "identity");
    if (!input.tztcExpiresAt) issue(issues, "tztcExpiresAt", "REQUIRED_TZTC_EXPIRES_AT", "identity");
    else if (!expiresAt) issue(issues, "tztcExpiresAt", "INVALID_TZTC_EXPIRES_AT", "identity");
    if (issuedAt && expiresAt && issuedAt.getTime() > expiresAt.getTime()) {
      issue(issues, "tztcExpiresAt", "TZTC_DATE_ORDER", "identity");
    }
  }
  if (!input.stateless && input.citizenships.length === 0) {
    issue(issues, "citizenships", "REQUIRED_CITIZENSHIP_OR_STATELESS", "citizenship");
  }
  if (input.phone && !E164_PHONE.test(input.phone)) issue(issues, "phone", "INVALID_PHONE_E164", "phone");
  return { complete: issues.length === 0, nextStep: issues[0]?.step ?? "summary", issues };
}

export function intakeR1Summary(input: IntakeR1Input): IntakeR1Summary {
  const normalized = normalizeIntakeR1Input(input);
  return { ...normalized, citizenships: [...normalized.citizenships] };
}

export function buildIntakeR1State(
  stored: {
    version: number;
    status: IntakeR1Status;
    currentStep: IntakeR1Step;
    input: IntakeR1Input;
    updatedAt: string;
    submittedAt: string | null;
    legacyImported: boolean;
  },
  now = new Date(),
): IntakeR1State {
  const input = normalizeIntakeR1Input(stored.input);
  const validation = validateIntakeR1(input, now);
  return {
    schemaVersion: INTAKE_R1_SCHEMA_VERSION,
    version: stored.version,
    status: stored.status,
    currentStep: stored.status === "documents" ? "documents" : stored.currentStep,
    input,
    summary: intakeR1Summary(input),
    validation: stored.status === "documents" ? { ...validation, nextStep: "documents" } : validation,
    updatedAt: stored.updatedAt,
    submittedAt: stored.submittedAt,
    legacyImported: stored.legacyImported,
  };
}
