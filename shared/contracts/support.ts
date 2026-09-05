export type SupportMessage = { id: string; author: "account" | "staff"; body: string; createdAt: string };
export type SupportRequest = { id: string; kind: "document" | "question"; text: string; createdAt: string };
export type SupportConversation = {
  messages: SupportMessage[];
  requests: SupportRequest[];
  nextCursor: string | null;
  waitingForOperator: boolean;
  unreadReplies: number;
};
export type SupportTicket = { dossierId: string; status: string; updatedAt: string; assignedToMe: boolean };
