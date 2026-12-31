import { describe, expect, it } from "vitest";
import { InMemoryStorage } from "../../src/adapters/storage/memory.js";
import type { MemoryRecord } from "../../src/core/types.js";

function record(partial: Partial<MemoryRecord> & Pick<MemoryRecord, "id" | "userId" | "content">): MemoryRecord {
  const now = new Date("2026-01-01T00:00:00.000Z");
  return {
    metadata: {},
    importance: 0.5,
    createdAt: now,
    updatedAt: now,
    lastAccessedAt: now,
    embedding: [1, 0, 0],
    ...partial,
  };
}

describe("InMemoryStorage", () => {
  it("inserts, updates, searches, and deletes by user", async () => {
    const storage = new InMemoryStorage();
    await storage.insert(record({ id: "1", userId: "u1", content: "likes tea", embedding: [1, 0] }));
    await storage.insert(record({ id: "2", userId: "u1", content: "lives in Rome", embedding: [0, 1] }));
    await storage.insert(record({ id: "3", userId: "u2", content: "other user", embedding: [1, 0] }));

    const hits = await storage.searchByEmbedding("u1", [0.9, 0.1], 2);
    expect(hits[0]?.record.id).toBe("1");
    expect(hits).toHaveLength(2);

    await storage.update("1", { content: "likes green tea" });
    expect((await storage.get("1"))?.content).toBe("likes green tea");

    expect(await storage.delete("2")).toBe(true);
    expect(await storage.get("2")).toBeNull();
    expect((await storage.searchByEmbedding("u1", [0, 1], 5)).map((hit) => hit.record.id)).not.toContain(
      "2",
    );
    expect(await storage.deleteByUser("u1")).toBe(1);
    expect(await storage.listByUser("u2")).toHaveLength(1);
  });
});
