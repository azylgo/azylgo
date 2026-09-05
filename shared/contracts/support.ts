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
export type SupportRequest = { id: string; kind: "document" | "question"; text: string; createdAt: string };
export type SupportConversation = {
  messages: SupportMessage[];
  requests: SupportRequest[];
  readerLanguageTag: string;
  nextCursor: string | null;
  waitingForOperator: boolean;
  unreadReplies: number;
};
export type SupportTicket = { dossierId: string; status: string; updatedAt: string; assignedToMe: boolean };
