import { DatabaseSync } from "node:sqlite";
import { cosineSimilarity } from "../../core/similarity.js";
import type { MemoryRecord, StorageAdapter } from "../../core/types.js";

interface MemoryRow {
  id: string;
  user_id: string;
  content: string;
  metadata: string;
  importance: number;
  created_at: string;
  updated_at: string;
  last_accessed_at: string;
  embedding: Uint8Array;
}

function encodeEmbedding(embedding: number[]): Uint8Array {
  return new Uint8Array(Float32Array.from(embedding).buffer);
}

function decodeEmbedding(blob: Uint8Array): number[] {
  const copy = blob.buffer.slice(blob.byteOffset, blob.byteOffset + blob.byteLength);
  return Array.from(new Float32Array(copy));
}

function rowToRecord(row: MemoryRow): MemoryRecord {
  return {
    id: row.id,
    userId: row.user_id,
    content: row.content,
    metadata: JSON.parse(row.metadata) as Record<string, unknown>,
    importance: row.importance,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
    lastAccessedAt: new Date(row.last_accessed_at),
    embedding: decodeEmbedding(row.embedding),
  };
}

/**
 * SQLite storage using Node's built-in sqlite module.
 * Vectors are stored as blobs; nearest-neighbor ranking uses cosine similarity in process.
 */
export class SqliteStorage implements StorageAdapter {
  private db: DatabaseSync | null = null;

  constructor(private readonly dbPath: string) {}

  async init(): Promise<void> {
    if (this.db) {
      return;
    }

    this.db = new DatabaseSync(this.dbPath);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        content TEXT NOT NULL,
        metadata TEXT NOT NULL,
        importance REAL NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_accessed_at TEXT NOT NULL,
        embedding BLOB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_memories_user ON memories(user_id);
    `);
  }

  async insert(record: MemoryRecord): Promise<void> {
    const db = this.requireDb();
    db.prepare(
      `INSERT INTO memories (
        id, user_id, content, metadata, importance,
        created_at, updated_at, last_accessed_at, embedding
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      record.id,
      record.userId,
      record.content,
      JSON.stringify(record.metadata),
      record.importance,
      record.createdAt.toISOString(),
      record.updatedAt.toISOString(),
      record.lastAccessedAt.toISOString(),
      encodeEmbedding(record.embedding),
    );
  }

  async update(
    id: string,
    patch: Partial<Omit<MemoryRecord, "id" | "userId">>,
  ): Promise<void> {
    const current = await this.get(id);
    if (!current) {
      throw new Error(`Memory not found: ${id}`);
    }

    const next: MemoryRecord = { ...current, ...patch, id, userId: current.userId };
    this.requireDb()
      .prepare(
        `UPDATE memories SET
          content = ?, metadata = ?, importance = ?,
          created_at = ?, updated_at = ?, last_accessed_at = ?, embedding = ?
        WHERE id = ?`,
      )
      .run(
        next.content,
        JSON.stringify(next.metadata),
        next.importance,
        next.createdAt.toISOString(),
        next.updatedAt.toISOString(),
        next.lastAccessedAt.toISOString(),
        encodeEmbedding(next.embedding),
        id,
      );
  }

  async delete(id: string): Promise<boolean> {
    const result = this.requireDb().prepare("DELETE FROM memories WHERE id = ?").run(id);
    return Number(result.changes) > 0;
  }

  async deleteByUser(userId: string): Promise<number> {
    const result = this.requireDb().prepare("DELETE FROM memories WHERE user_id = ?").run(userId);
    return Number(result.changes);
  }

  async get(id: string): Promise<MemoryRecord | null> {
    const row = this.requireDb().prepare("SELECT * FROM memories WHERE id = ?").get(id) as
      | unknown
      | undefined;
    return row ? rowToRecord(row as MemoryRow) : null;
  }

  async listByUser(userId: string): Promise<MemoryRecord[]> {
    const rows = this.requireDb()
      .prepare("SELECT * FROM memories WHERE user_id = ?")
      .all(userId) as unknown as MemoryRow[];
    return rows.map(rowToRecord);
  }

  async listAll(): Promise<MemoryRecord[]> {
    const rows = this.requireDb().prepare("SELECT * FROM memories").all() as unknown as MemoryRow[];
    return rows.map(rowToRecord);
  }

  async searchByEmbedding(
    userId: string,
    embedding: number[],
    limit: number,
  ): Promise<Array<{ record: MemoryRecord; similarity: number }>> {
    return (await this.listByUser(userId))
      .map((record) => ({
        record,
        similarity: cosineSimilarity(embedding, record.embedding),
      }))
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, Math.max(0, limit));
  }

  async close(): Promise<void> {
    this.db?.close();
    this.db = null;
  }

  private requireDb(): DatabaseSync {
    if (!this.db) {
      throw new Error("SqliteStorage is not initialized. Call init() first.");
    }
    return this.db;
  }
}
