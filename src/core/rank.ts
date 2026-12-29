import { DEFAULT_RANK_WEIGHTS, RECENCY_HALF_LIFE_DAYS } from "./defaults.js";
import { clamp01 } from "./similarity.js";
import type { MemoryRecord, RankWeights, ScoreBreakdown } from "./types.js";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Recency score from last access, using exponential half-life. */
export function recencyScore(lastAccessedAt: Date, now = new Date()): number {
  const ageDays = Math.max(0, (now.getTime() - lastAccessedAt.getTime()) / MS_PER_DAY);
  return clamp01(Math.pow(0.5, ageDays / RECENCY_HALF_LIFE_DAYS));
}

/** Weighted blend of similarity, recency, and importance. */
export function scoreMemory(
  record: MemoryRecord,
  similarity: number,
  weights: RankWeights = DEFAULT_RANK_WEIGHTS,
  now = new Date(),
): ScoreBreakdown {
  const recency = recencyScore(record.lastAccessedAt, now);
  const importance = clamp01(record.importance);
  const similarity01 = clamp01((similarity + 1) / 2);

  const total =
    weights.similarity * similarity01 +
    weights.recency * recency +
    weights.importance * importance;

  return { similarity: similarity01, recency, importance, total };
}

export function mergeRankWeights(partial?: Partial<RankWeights>): RankWeights {
  return {
    similarity: partial?.similarity ?? DEFAULT_RANK_WEIGHTS.similarity,
    recency: partial?.recency ?? DEFAULT_RANK_WEIGHTS.recency,
    importance: partial?.importance ?? DEFAULT_RANK_WEIGHTS.importance,
  };
}
