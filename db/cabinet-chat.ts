import { env } from "cloudflare:workers";
import type { PortalUser } from "../lib/portal-auth";
import { getDashboard, PortalActionError } from "./portal";

type RuntimeEnv = CloudflareEnv & { DB?: D1Database };
export type CabinetMessage = { id: string; role: "user" | "assistant"; content: string; createdAt: string };

function database() {
  const db = (env as RuntimeEnv).DB;
  if (!db) throw new PortalActionError("Rozmowa jest chwilowo niedostępna.", 503);
  return db;
}

async function ensureSchema(db: D1Database) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS cabinet_conversations (id TEXT PRIMARY KEY, account_id TEXT NOT NULL UNIQUE, profile_id TEXT, locale TEXT NOT NULL DEFAULT 'pl', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (account_id) REFERENCES accounts(id), FOREIGN KEY (profile_id) REFERENCES person_profiles(id))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS cabinet_messages (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('user','assistant')), content TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (conversation_id) REFERENCES cabinet_conversations(id))`),
    db.prepare(`CREATE INDEX IF NOT EXISTS cabinet_message_conversation_idx ON cabinet_messages(conversation_id, created_at)`),
  ]);
}

async function conversationFor(user: PortalUser, locale = "pl") {
  const db = database();
  const dashboard = await getDashboard(user);
  await ensureSchema(db);
  const existing = await db.prepare(`SELECT id FROM cabinet_conversations WHERE account_id = ? LIMIT 1`).bind(dashboard.account.id).first<{ id: string }>();
  if (existing) return { db, id: existing.id, dashboard };
  const id = crypto.randomUUID();
  const profileId = dashboard.profiles[0]?.id ?? null;
  await db.prepare(`INSERT INTO cabinet_conversations (id, account_id, profile_id, locale) VALUES (?, ?, ?, ?)`).bind(id, dashboard.account.id, profileId, locale).run();
  return { db, id, dashboard };
}

export async function getCabinetMessages(user: PortalUser, limit = 80): Promise<CabinetMessage[]> {
  const { db, id } = await conversationFor(user);
  const rows = await db.prepare(`SELECT id, role, content, created_at FROM cabinet_messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT ?`).bind(id, Math.max(1, Math.min(limit, 100))).all<{ id: string; role: "user" | "assistant"; content: string; created_at: string }>();
  return (rows.results ?? []).reverse().map((row) => ({ id: row.id, role: row.role, content: row.content, createdAt: row.created_at }));
}

export async function appendCabinetExchange(user: PortalUser, userContent: string, assistantContent: string, locale = "pl") {
  const { db, id, dashboard } = await conversationFor(user, locale);
  const userId = crypto.randomUUID(); const assistantId = crypto.randomUUID();
  await db.batch([
    db.prepare(`INSERT INTO cabinet_messages (id, conversation_id, role, content) VALUES (?, ?, 'user', ?)`).bind(userId, id, userContent),
    db.prepare(`INSERT INTO cabinet_messages (id, conversation_id, role, content) VALUES (?, ?, 'assistant', ?)`).bind(assistantId, id, assistantContent),
    db.prepare(`UPDATE cabinet_conversations SET locale = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).bind(locale, id),
    db.prepare(`INSERT INTO audit_events (id, profile_id, actor_account_id, action, target_id, metadata_json) VALUES (?, ?, ?, 'cabinet.chat.exchange', ?, ?)`).bind(crypto.randomUUID(), dashboard.profiles[0]?.id ?? null, dashboard.account.id, id, JSON.stringify({ userMessageId: userId, assistantMessageId: assistantId })),
  ]);
  return getCabinetMessages(user);
}
