import { describe, expect, it } from "vitest";
import { InMemoryStorage } from "../../src/adapters/storage/memory.js";
import { applyDecay, decayedImportance } from "../../src/core/decay.js";
import { recencyScore, scoreMemory } from "../../src/core/rank.js";
import type { MemoryRecord } from "../../src/core/types.js";

function memory(partial: Partial<MemoryRecord> = {}): MemoryRecord {
  const created = new Date("2026-01-01T00:00:00.000Z");
  return {
    id: "m1",
    userId: "u1",
    content: "User likes tea",
    metadata: {},
    importance: 0.8,
    createdAt: created,
    updatedAt: created,
    lastAccessedAt: created,
    embedding: [1, 0],
    ...partial,
  };
}

describe("ranking", () => {
  it("scores recent, similar, important memories higher", () => {
    const now = new Date("2026-01-02T00:00:00.000Z");
    const strong = scoreMemory(memory({ lastAccessedAt: now, importance: 1 }), 0.9, undefined, now);
    const weak = scoreMemory(
      memory({ lastAccessedAt: new Date("2025-01-01T00:00:00.000Z"), importance: 0.1 }),
      0.1,
      undefined,
      now,
    );

    expect(strong.total).toBeGreaterThan(weak.total);
    expect(recencyScore(now, now)).toBe(1);
  });
});

describe("decay", () => {
  it("lowers importance over unused days and deletes faded memories", async () => {
    const storage = new InMemoryStorage();
    const old = memory({
      id: "old",
      importance: 0.06,
      lastAccessedAt: new Date("2025-01-01T00:00:00.000Z"),
    });
    const fresh = memory({
      id: "fresh",
      importance: 0.9,
      lastAccessedAt: new Date("2026-06-01T00:00:00.000Z"),
    });

    await storage.insert(old);
    await storage.insert(fresh);

    const now = new Date("2026-06-02T00:00:00.000Z");
    expect(decayedImportance(old, now)).toBeLessThan(0.05);

    const deleted = await applyDecay(storage, { userId: "u1", now, minImportance: 0.05 });
    expect(deleted).toBe(1);
    expect(await storage.get("old")).toBeNull();
    expect((await storage.get("fresh"))?.importance).toBeGreaterThan(0.8);
  });
});
