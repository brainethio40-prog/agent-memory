import type { RankWeights } from "./types.js";

export const DEFAULT_DB_PATH = "./agent-mahder.db";
export const DEFAULT_SEARCH_LIMIT = 5;
export const DEFAULT_MIN_IMPORTANCE = 0.05;
export const DEFAULT_CANDIDATE_MULTIPLIER = 4;

export const DEFAULT_RANK_WEIGHTS: RankWeights = {
  similarity: 0.6,
  recency: 0.25,
  importance: 0.15,
};

/** Recency half-life in days. Newer memories score closer to 1. */
export const RECENCY_HALF_LIFE_DAYS = 14;

/** Daily importance multiplier when a memory is unused. */
export const DECAY_PER_DAY = 0.98;

export const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1";
export const DEFAULT_OPENAI_MODEL = "gpt-4o-mini";
export const DEFAULT_OPENAI_EMBEDDING_MODEL = "text-embedding-3-small";
export const DEFAULT_OPENAI_EMBEDDING_DIMENSIONS = 1536;

export const DEFAULT_ANTHROPIC_BASE_URL = "https://api.anthropic.com/v1";
export const DEFAULT_ANTHROPIC_MODEL = "claude-3-5-haiku-latest";
export const DEFAULT_ANTHROPIC_VERSION = "2023-06-01";
