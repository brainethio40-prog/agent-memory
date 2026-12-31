export type FactKind = "durable" | "temporary" | "lesson";

export interface MemoryHistoryEntry {
  at: string;
  content: string;
}

/** A stored fact after extraction, or an updated fact. */
export interface MemoryRecord {
  id: string;
  userId: string;
  content: string;
  metadata: Record<string, unknown>;
  /** 0..1. Higher values survive decay longer. */
  importance: number;
  createdAt: Date;
  updatedAt: Date;
  lastAccessedAt: Date;
  embedding: number[];
}

export interface AddInput {
  userId: string;
  /** Raw conversation text. Facts are extracted unless extractFacts is false. */
  content: string;
  metadata?: Record<string, unknown>;
}

export interface SearchInput {
  userId: string;
  query: string;
  /** Defaults to 5. */
  limit?: number;
  /** Default "fact" skips lessons. Use "lesson" or "any" to include them. */
  kind?: "fact" | "lesson" | "any";
}

export interface ScoreBreakdown {
  similarity: number;
  recency: number;
  importance: number;
  total: number;
}

export interface SearchResult {
  memory: MemoryRecord;
  score: ScoreBreakdown;
  /** True when a temporary fact's expected end time has passed. */
  expired: boolean;
  source: AnswerSource;
}

export interface AnswerSource {
  id: string;
  content: string;
  savedAt: string;
  kind: FactKind | string;
  /** Human line for UIs: "Remembered from 12 May: lives in Berlin". */
  line: string;
}

export interface DeleteStoreClear {
  name: "primary" | "embeddings" | "cache" | "logs";
  cleared: boolean;
  entries: number;
  note?: string;
}

/** Honest proof of deletion. Embeddings live in the primary row; there is no separate vector DB. */
export interface DeleteResult {
  ok: boolean;
  removed: number;
  ids: string[];
  contents: string[];
  stores: DeleteStoreClear[];
  query?: string;
  /** When the delete ran. */
  deletedAt: string;
  /** True if a targeted record could not be removed. Empty match is leftover: false. */
  leftover: boolean;
  /** Wipe-all was requested but confirm was not set. Nothing was deleted. */
  needsConfirm?: boolean;
  /** Set when the user asked to change model training, which this library cannot do. */
  refused?: string;
}

export interface DeleteInput {
  id?: string;
  /** When set without id, deletes every memory for this user. */
  userId?: string;
  /** Semantic forget: delete memories matching this query for userId. */
  query?: string;
}

export interface ForgetInput {
  userId: string;
  utterance: string;
  /** Required for wipe-all ("forget everything"). Specific topics do not need it. */
  confirm?: boolean;
  /** Delete these ids (e.g. "forget them" = last retrieved facts). */
  ids?: string[];
}

export interface LessonInput {
  userId: string;
  step: string;
  cause: string;
  fix: string;
  context?: string;
}

export interface DecayOptions {
  userId?: string;
  /** Memories below this importance after decay are deleted. Default 0.05. */
  minImportance?: number;
}

export interface RankWeights {
  similarity: number;
  recency: number;
  importance: number;
}

export type MemoryEventType =
  | "fact.extracted"
  | "memory.saved"
  | "memory.updated"
  | "memory.searched"
  | "knowledge.registered"
  | "lesson.recorded"
  | "delete.locate"
  | "delete.store"
  | "delete.confirm";

export type DeleteLocateScope = "id" | "user" | "semantic" | "wipe";

/**
 * Activity events for UIs. No private fact text — ids, kinds, and counts only.
 */
export type MemoryEvent =
  | {
      type: "fact.extracted";
      at: string;
      kind: FactKind;
      count: number;
    }
  | {
      type: "memory.saved";
      at: string;
      id: string;
      kind: FactKind | string;
    }
  | {
      type: "memory.updated";
      at: string;
      id: string;
      kind: FactKind | string;
    }
  | {
      type: "memory.searched";
      at: string;
      retrieved: number;
      kinds: string[];
    }
  | {
      type: "knowledge.registered";
      at: string;
      id: string;
      kind: FactKind | string;
    }
  | {
      type: "lesson.recorded";
      at: string;
      id: string;
    }
  | {
      type: "delete.locate";
      at: string;
      matched: number;
      scope: DeleteLocateScope;
    }
  | {
      type: "delete.store";
      at: string;
      store: DeleteStoreClear["name"];
      entries: number;
      cleared: boolean;
    }
  | {
      type: "delete.confirm";
      at: string;
      removed: number;
      leftover: boolean;
    };

export type MemoryEventListener = (event: MemoryEvent) => void;

export interface MemoryConfig {
  llm?: LLMAdapter;
  embeddings?: EmbeddingAdapter;
  storage?: StorageAdapter;
  /** Used when storage is omitted. Default "./agent-mahder.db". */
  dbPath?: string;
  rankWeights?: Partial<RankWeights>;
  /** Extract key facts with the LLM before storing. Default true. */
  extractFacts?: boolean;
  /** Lightly decay memories during search. Default true. */
  autoDecay?: boolean;
  /** Optional subscriber for the typed activity stream. */
  onEvent?: MemoryEventListener;
}

/** Any chat model that can return a completion string. */
export interface LLMAdapter {
  complete(input: { system?: string; prompt: string }): Promise<string>;
}

/** Any embedding model. */
export interface EmbeddingAdapter {
  dimensions(): number;
  embed(texts: string[]): Promise<number[][]>;
}

/** Persistence for memory records. Postgres/pgvector can implement this later. */
export interface StorageAdapter {
  init?(): Promise<void>;
  insert(record: MemoryRecord): Promise<void>;
  update(
    id: string,
    patch: Partial<Omit<MemoryRecord, "id" | "userId">>,
  ): Promise<void>;
  delete(id: string): Promise<boolean>;
  deleteByUser(userId: string): Promise<number>;
  get(id: string): Promise<MemoryRecord | null>;
  listByUser(userId: string): Promise<MemoryRecord[]>;
  /** Optional full scan used by decay() when no userId is given. */
  listAll?(): Promise<MemoryRecord[]>;
  /**
   * Return candidate memories for a user, nearest first.
   * SQLite stores vectors and scores them in process for v1.
   */
  searchByEmbedding(
    userId: string,
    embedding: number[],
    limit: number,
  ): Promise<Array<{ record: MemoryRecord; similarity: number }>>;
  close?(): Promise<void>;
}

/** A fact produced by the extractor before it is stored. */
export interface ExtractedFact {
  content: string;
  importance: number;
  kind: FactKind;
  /** ISO timestamp when a temporary state is expected to end. */
  expiresAt: string | null;
  durationHint: string | null;
}
