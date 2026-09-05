export type SupportMessageTranslation = {
  status: "pending" | "ready" | "failed";
  body: string | null;
  languageTag: string;
};
/** `body` is always the author's original text; `translation` is additive. */
export type SupportMessage = {
  id: string;
  author: "account" | "staff";
  body: string;
  createdAt: string;
  sourceLanguageTag: string;
  readerLanguageTag: string;
  translation: SupportMessageTranslation | null;
};
export type SupportRequest = {
  id: string;
  kind: "document" | "question";
  requestKind: "question" | "document" | "page" | "readable_copy";
  text: string;
  status: "open" | "answered_pending_review";
  packageId: string | null;
  documentKey: string | null;
  pageId: string | null;
  responseUploadSessionId: string | null;
  responseText: string | null;
  dueOn: string | null;
  createdAt: string;
  answeredAt: string | null;
};
export type SupportConversation = {
  messages: SupportMessage[];
  requests: SupportRequest[];
  readerLanguageTag: string;
  nextCursor: string | null;
  waitingForOperator: boolean;
  unreadReplies: number;
};
export type SupportTicket = { dossierId: string; status: string; updatedAt: string; assignedToMe: boolean };
