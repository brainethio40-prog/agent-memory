import { cosineSimilarity } from "../../core/similarity.js";
import type { MemoryRecord, StorageAdapter } from "../../core/types.js";

function cloneRecord(record: MemoryRecord): MemoryRecord {
  return {
    ...record,
    metadata: { ...record.metadata },
    createdAt: new Date(record.createdAt),
    updatedAt: new Date(record.updatedAt),
    lastAccessedAt: new Date(record.lastAccessedAt),
    embedding: [...record.embedding],
  };
}

/** In-memory store for tests and short-lived processes. */
export class InMemoryStorage implements StorageAdapter {
  private readonly records = new Map<string, MemoryRecord>();

  async insert(record: MemoryRecord): Promise<void> {
    this.records.set(record.id, cloneRecord(record));
  }

  async update(
    id: string,
    patch: Partial<Omit<MemoryRecord, "id" | "userId">>,
  ): Promise<void> {
    const current = this.records.get(id);
    if (!current) {
      throw new Error(`Memory not found: ${id}`);
    }

    this.records.set(id, cloneRecord({ ...current, ...patch, id, userId: current.userId }));
  }

  async delete(id: string): Promise<boolean> {
    return this.records.delete(id);
  }

  async deleteByUser(userId: string): Promise<number> {
    let deleted = 0;
    for (const [id, record] of this.records) {
      if (record.userId === userId) {
        this.records.delete(id);
        deleted += 1;
      }
    }
    return deleted;
  }

  async get(id: string): Promise<MemoryRecord | null> {
    const record = this.records.get(id);
    return record ? cloneRecord(record) : null;
  }

  async listByUser(userId: string): Promise<MemoryRecord[]> {
    return [...this.records.values()]
      .filter((record) => record.userId === userId)
      .map(cloneRecord);
  }

  async listAll(): Promise<MemoryRecord[]> {
    return [...this.records.values()].map(cloneRecord);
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
}
