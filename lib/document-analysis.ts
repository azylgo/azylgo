export const DOCUMENT_ANALYSIS_PROVIDER = "azylgo-private-ai-eu";
export const MAX_ANALYSIS_FILE_BYTES = 12 * 1024 * 1024;

export const DOCUMENT_TYPES = [
  "negative_decision",
  "positive_decision",
  "summons",
  "detention_order",
  "return_decision",
  "interview_protocol",
  "identity_document",
  "medical_document",
  "letter",
  "other",
  "unknown",
] as const;

export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export type DocumentImportantDate = {
  date: string;
  label: string;
  sourceText: string;
};

export type DocumentAnalysis = {
  documentType: DocumentType;
  documentTitle: string;
  authority: string;
  caseNumber: string;
  documentDate: string | null;
  deadlineText: string;
  summary: string;
  missingPageWarnings: string[];
  importantDates: DocumentImportantDate[];
  warnings: string[];
  requiresHumanReview: true;
};

export type DocumentAnalysisResult = {
  extractedText: string;
  analysis: DocumentAnalysis;
  provider: typeof DOCUMENT_ANALYSIS_PROVIDER;
};
