import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SqliteStorage } from "../../src/adapters/storage/sqlite.js";
import type { MemoryRecord } from "../../src/core/types.js";

function record(id: string, embedding: number[]): MemoryRecord {
  const now = new Date("2026-01-01T00:00:00.000Z");
  return {
    id,
    userId: "u1",
    content: id,
    metadata: { source: "test" },
    importance: 0.7,
    createdAt: now,
    updatedAt: now,
    lastAccessedAt: now,
    embedding,
  };
}

describe("SqliteStorage", () => {
  it("persists vectors and returns nearest memories", async () => {
    const dir = mkdtempSync(join(tmpdir(), "agent-mahder-"));
    const storage = new SqliteStorage(join(dir, "test.db"));
    await storage.init();

    await storage.insert(record("tea", [1, 0, 0]));
    await storage.insert(record("city", [0, 1, 0]));

    const hits = await storage.searchByEmbedding("u1", [0.95, 0.05, 0], 1);
    expect(hits[0]?.record.id).toBe("tea");

    await storage.update("tea", { content: "likes tea" });
    expect((await storage.get("tea"))?.content).toBe("likes tea");
    expect(await storage.listAll()).toHaveLength(2);

    await storage.close();
  });

  it("removes the row and its embedding so lookup and search both miss it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "agent-mahder-"));
    const storage = new SqliteStorage(join(dir, "test.db"));
    await storage.init();

    await storage.insert(record("tea", [1, 0, 0]));
    await storage.insert(record("city", [0, 1, 0]));
    expect(await storage.delete("tea")).toBe(true);

    expect(await storage.get("tea")).toBeNull();
    expect(await storage.listAll()).toHaveLength(1);
    const hits = await storage.searchByEmbedding("u1", [1, 0, 0], 5);
    expect(hits.map((hit) => hit.record.id)).not.toContain("tea");
    expect(hits[0]?.record.id).toBe("city");

    await storage.close();
  });
});
