import { DatabaseSync } from "node:sqlite";

export type ChatRow = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
};

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
};

export class ChatStore {
  private db: DatabaseSync;

  constructor(dbPath: string) {
    this.db = new DatabaseSync(dbPath);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS chats (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        title TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS chat_messages (
        id TEXT PRIMARY KEY,
        chat_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_chats_user ON chats(user_id, updated_at);
      CREATE INDEX IF NOT EXISTS idx_msgs_chat ON chat_messages(chat_id, created_at);
    `);
  }

  list(userId: string): ChatRow[] {
    const rows = this.db
      .prepare(
        "SELECT id, title, created_at, updated_at FROM chats WHERE user_id = ? ORDER BY updated_at DESC LIMIT 80",
      )
      .all(userId) as Array<{ id: string; title: string; created_at: string; updated_at: string }>;
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  create(userId: string, title = "New chat"): ChatRow {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    this.db
      .prepare("INSERT INTO chats (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
      .run(id, userId, title, now, now);
    return { id, title, createdAt: now, updatedAt: now };
  }

  get(userId: string, chatId: string): { chat: ChatRow; messages: ChatMessage[] } | null {
    const row = this.db
      .prepare("SELECT id, title, created_at, updated_at FROM chats WHERE id = ? AND user_id = ?")
      .get(chatId, userId) as
      | { id: string; title: string; created_at: string; updated_at: string }
      | undefined;
    if (!row) return null;
    const messages = this.db
      .prepare(
        "SELECT id, role, content, created_at FROM chat_messages WHERE chat_id = ? ORDER BY created_at ASC",
      )
      .all(chatId) as Array<{ id: string; role: string; content: string; created_at: string }>;
    return {
      chat: {
        id: row.id,
        title: row.title,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      },
      messages: messages.map((msg) => ({
        id: msg.id,
        role: msg.role === "assistant" ? "assistant" : "user",
        content: msg.content,
        createdAt: msg.created_at,
      })),
    };
  }

  append(
    userId: string,
    chatId: string,
    userText: string,
    assistantText: string,
  ): ChatRow | null {
    const owned = this.get(userId, chatId);
    if (!owned) return null;
    const now = new Date().toISOString();
    const insert = this.db.prepare(
      "INSERT INTO chat_messages (id, chat_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)",
    );
    insert.run(crypto.randomUUID(), chatId, "user", userText, now);
    insert.run(crypto.randomUUID(), chatId, "assistant", assistantText, now);
    const title =
      owned.chat.title === "New chat" || owned.chat.title === ""
        ? userText.slice(0, 48)
        : owned.chat.title;
    this.db
      .prepare("UPDATE chats SET title = ?, updated_at = ? WHERE id = ? AND user_id = ?")
      .run(title, now, chatId, userId);
    return { ...owned.chat, title, updatedAt: now };
  }

  history(userId: string, chatId: string): Array<{ role: "user" | "assistant"; content: string }> {
    return this.get(userId, chatId)?.messages.map((msg) => ({ role: msg.role, content: msg.content })) ?? [];
  }

  remove(userId: string, chatId: string): boolean {
    const owned = this.db.prepare("SELECT id FROM chats WHERE id = ? AND user_id = ?").get(chatId, userId);
    if (!owned) return false;
    this.db.prepare("DELETE FROM chat_messages WHERE chat_id = ?").run(chatId);
    this.db.prepare("DELETE FROM chats WHERE id = ?").run(chatId);
    return true;
  }
}
