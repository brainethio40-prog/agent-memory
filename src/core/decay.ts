import { DECAY_PER_DAY, DEFAULT_MIN_IMPORTANCE } from "./defaults.js";
import { clamp01 } from "./similarity.js";
import { isLesson } from "./time.js";
import type { MemoryRecord, StorageAdapter } from "./types.js";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Lower importance as unused time grows. Recently accessed memories fade slowly. */
export function decayedImportance(record: MemoryRecord, now = new Date()): number {
  const ageDays = Math.max(0, (now.getTime() - record.lastAccessedAt.getTime()) / MS_PER_DAY);
  return clamp01(record.importance * Math.pow(DECAY_PER_DAY, ageDays));
}

/**
 * Apply decay to stored memories and delete those that fall below minImportance.
 * Returns how many records were deleted.
 */
export async function applyDecay(
  storage: StorageAdapter,
  options: { userId?: string; minImportance?: number; now?: Date } = {},
): Promise<number> {
  const minImportance = options.minImportance ?? DEFAULT_MIN_IMPORTANCE;
  const now = options.now ?? new Date();

  const records = options.userId
    ? await storage.listByUser(options.userId)
    : await listAll(storage);

  let deleted = 0;

  for (const record of records) {
    if (isLesson(record)) {
      continue;
    }
    const importance = decayedImportance(record, now);
    if (importance < minImportance) {
      await storage.delete(record.id);
      deleted += 1;
      continue;
    }

    if (importance !== record.importance) {
      await storage.update(record.id, { importance, updatedAt: now });
    }
  }

  return deleted;
}

async function listAll(storage: StorageAdapter): Promise<MemoryRecord[]> {
  if (typeof storage.listAll === "function") {
    return storage.listAll();
  }

  throw new Error("decay() without userId requires a storage adapter that can list all memories");
}
