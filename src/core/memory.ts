import {
  DEFAULT_CANDIDATE_MULTIPLIER,
  DEFAULT_DB_PATH,
  DEFAULT_SEARCH_LIMIT,
} from "./defaults.js";
import { applyDecay } from "./decay.js";
import { extractFacts } from "./extract.js";
import { mergeRankWeights, scoreMemory } from "./rank.js";
import { reconcileFact } from "./reconcile.js";
import type {
  AddInput,
  DecayOptions,
  DeleteInput,
  EmbeddingAdapter,
  LLMAdapter,
  MemoryConfig,
  MemoryRecord,
  RankWeights,
  SearchInput,
  SearchResult,
  StorageAdapter,
} from "./types.js";
import { SqliteStorage } from "../adapters/storage/sqlite.js";
import { MockEmbeddings } from "../adapters/embeddings/mock.js";
import { OpenAICompatibleEmbeddings } from "../adapters/embeddings/openai-compatible.js";
import { OpenAICompatibleLLM } from "../adapters/llm/openai-compatible.js";

function newId(): string {
  return crypto.randomUUID();
}

function requireAdapter<T>(value: T | undefined, message: string): T {
  if (!value) {
    throw new Error(message);
  }
  return value;
}

/**
 * Long-term memory for one or more users.
 * add() extracts facts, search() recalls the relevant ones, decay() lets unused facts fade.
 */
export class Memory {
  private readonly llm: LLMAdapter;
  private readonly embeddings: EmbeddingAdapter;
  private readonly storage: StorageAdapter;
  private readonly rankWeights: RankWeights;
  private readonly extractFactsEnabled: boolean;
  private readonly autoDecay: boolean;
  private ready: Promise<void> | null = null;

  constructor(config: MemoryConfig = {}) {
    this.llm = config.llm ?? createDefaultLLM();
    this.embeddings = config.embeddings ?? createDefaultEmbeddings();
    this.storage =
      config.storage ??
      new SqliteStorage(
        config.dbPath ??
          process.env.AGENT_MAHDER_DB_PATH ??
          process.env.AGENT_MEMORY_DB_PATH ??
          DEFAULT_DB_PATH,
      );
    this.rankWeights = mergeRankWeights(config.rankWeights);
    this.extractFactsEnabled = config.extractFacts ?? true;
    this.autoDecay = config.autoDecay ?? true;
  }

  /** Extract facts from conversation text and store or update them. */
  async add(input: AddInput): Promise<MemoryRecord[]> {
    await this.ensureReady();

    const facts = this.extractFactsEnabled
      ? await extractFacts(this.llm, input.content)
      : [{ content: input.content, importance: 0.5 }];

    if (facts.length === 0) {
      return [];
    }

    const embeddings = await this.embeddings.embed(facts.map((fact) => fact.content));
    const written: MemoryRecord[] = [];

    for (let i = 0; i < facts.length; i += 1) {
      const fact = facts[i];
      const embedding = embeddings[i];
      if (!fact || !embedding) {
        continue;
      }

      const record = await this.storeFact(input, fact, embedding);
      written.push(record);
    }

    return written;
  }

  /** Return the most relevant memories for a query. */
  async search(input: SearchInput): Promise<SearchResult[]> {
    await this.ensureReady();

    if (this.autoDecay) {
      await applyDecay(this.storage, { userId: input.userId });
    }

    const limit = input.limit ?? DEFAULT_SEARCH_LIMIT;
    const [queryEmbedding] = await this.embeddings.embed([input.query]);
    if (!queryEmbedding) {
      return [];
    }

    const candidates = await this.storage.searchByEmbedding(
      input.userId,
      queryEmbedding,
      Math.max(limit * DEFAULT_CANDIDATE_MULTIPLIER, limit),
    );

    const now = new Date();
    const ranked = candidates
      .map(({ record, similarity }) => ({
        memory: record,
        score: scoreMemory(record, similarity, this.rankWeights, now),
      }))
      .sort((a, b) => b.score.total - a.score.total)
      .slice(0, limit);

    for (const hit of ranked) {
      const lastAccessedAt = now;
      await this.storage.update(hit.memory.id, { lastAccessedAt });
      hit.memory.lastAccessedAt = lastAccessedAt;
    }

    return ranked;
  }

  /** Delete one memory by id, or every memory for a user. */
  async delete(input: DeleteInput): Promise<number> {
    await this.ensureReady();

    if (input.id) {
      return (await this.storage.delete(input.id)) ? 1 : 0;
    }

    if (input.userId) {
      return this.storage.deleteByUser(input.userId);
    }

    throw new Error("delete() requires an id or a userId");
  }

  /** Fade unused memories and drop those that become unimportant. */
  async decay(options: DecayOptions = {}): Promise<number> {
    await this.ensureReady();
    return applyDecay(this.storage, options);
  }

  async close(): Promise<void> {
    await this.storage.close?.();
  }

  private async storeFact(
    input: AddInput,
    fact: { content: string; importance: number },
    embedding: number[],
  ): Promise<MemoryRecord> {
    const nearby = await this.storage.searchByEmbedding(input.userId, embedding, 5);
    const decision = await reconcileFact(
      this.llm,
      fact,
      nearby.map((item) => item.record),
    );

    const now = new Date();
    const metadata = input.metadata ?? {};

    if (decision.action === "update") {
      const [updatedEmbedding] = await this.embeddings.embed([decision.content]);
      await this.storage.update(decision.id, {
        content: decision.content,
        importance: decision.importance,
        metadata,
        embedding: updatedEmbedding ?? embedding,
        updatedAt: now,
        lastAccessedAt: now,
      });

      const updated = await this.storage.get(decision.id);
      return requireAdapter(updated ?? undefined, `Updated memory missing: ${decision.id}`);
    }

    const record: MemoryRecord = {
      id: newId(),
      userId: input.userId,
      content: fact.content,
      metadata,
      importance: fact.importance,
      createdAt: now,
      updatedAt: now,
      lastAccessedAt: now,
      embedding,
    };

    await this.storage.insert(record);
    return record;
  }

  private async ensureReady(): Promise<void> {
    if (!this.ready) {
      this.ready = this.storage.init?.() ?? Promise.resolve();
    }
    await this.ready;
  }
}

export function createMemory(config?: MemoryConfig): Memory {
  return new Memory(config);
}

/** Alias for createMemory. Mahder (ማህደር) means archive or memory vault. */
export const createMahder = createMemory;

function createDefaultLLM(): LLMAdapter {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey && !isLocalBaseUrl(process.env.OPENAI_BASE_URL)) {
    throw new Error(
      "createMemory() needs an LLM. Pass config.llm or set OPENAI_API_KEY.",
    );
  }

  return new OpenAICompatibleLLM({
    apiKey: apiKey ?? "lm-studio",
    baseUrl: process.env.OPENAI_BASE_URL,
    model: process.env.OPENAI_MODEL,
  });
}

function createDefaultEmbeddings(): EmbeddingAdapter {
  const embeddingModel = process.env.OPENAI_EMBEDDING_MODEL ?? "";
  if (embeddingModel === "local-hash") {
    return new MockEmbeddings(256);
  }

  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey && !isLocalBaseUrl(process.env.OPENAI_BASE_URL)) {
    throw new Error(
      "createMemory() needs embeddings. Pass config.embeddings or set OPENAI_API_KEY.",
    );
  }

  return new OpenAICompatibleEmbeddings({
    apiKey: apiKey ?? "lm-studio",
    baseUrl: process.env.OPENAI_BASE_URL,
    model: process.env.OPENAI_EMBEDDING_MODEL,
  });
}

function isLocalBaseUrl(baseUrl: string | undefined): boolean {
  if (!baseUrl) {
    return false;
  }
  return /localhost|127\.0\.0\.1/.test(baseUrl);
}
