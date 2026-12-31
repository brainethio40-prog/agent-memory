import {
  DEFAULT_CANDIDATE_MULTIPLIER,
  DEFAULT_DB_PATH,
  DEFAULT_SEARCH_LIMIT,
} from "./defaults.js";
import { applyDecay } from "./decay.js";
import { deletionReceipt } from "./delete-result.js";
import { emitDeletion, factKinds, MemoryEventBus, nowIso } from "./events.js";
import { extractFacts } from "./extract.js";
import {
  classifyForget,
  exceptFromForget,
  factMatchesForgetTopic,
  looksLikeForget,
  looksLikeModelUnlearn,
} from "./forget.js";
import { toAnswerSource } from "./source.js";
import { mergeRankWeights, scoreMemory } from "./rank.js";
import { reconcileFact } from "./reconcile.js";
import { factKind, isExpired, isLesson } from "./time.js";
import type {
  AddInput,
  DecayOptions,
  DeleteInput,
  DeleteResult,
  EmbeddingAdapter,
  ExtractedFact,
  ForgetInput,
  LessonInput,
  LLMAdapter,
  MemoryConfig,
  MemoryEventListener,
  MemoryHistoryEntry,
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

function toHit(record: MemoryRecord, score: SearchResult["score"], now: Date): SearchResult {
  return {
    memory: record,
    score,
    expired: isExpired(record, now),
    source: toAnswerSource(record),
  };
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
  private readonly events: MemoryEventBus;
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
    this.events = new MemoryEventBus(config.onEvent);
  }

  /** Subscribe to the typed activity stream. Returns an unsubscribe function. */
  on(listener: MemoryEventListener): () => void {
    return this.events.on(listener);
  }

  off(listener: MemoryEventListener): void {
    this.events.off(listener);
  }

  /** Extract facts from conversation text and store or update them. */
  async add(input: AddInput): Promise<MemoryRecord[]> {
    await this.ensureReady();

    const facts = this.extractFactsEnabled
      ? await extractFacts(this.llm, input.content)
      : [
          {
            content: input.content,
            importance: 0.5,
            kind: "durable" as const,
            expiresAt: null,
            durationHint: null,
          },
        ];

    if (facts.length === 0) {
      return [];
    }

    for (const fact of facts) {
      this.events.emit({
        type: "fact.extracted",
        at: nowIso(),
        kind: fact.kind,
        count: 1,
      });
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

  /** Record a reflective lesson after a mistake. Same store as other facts. */
  async noteLesson(input: LessonInput): Promise<MemoryRecord> {
    await this.ensureReady();
    const prior = await this.search({
      userId: input.userId,
      query: `${input.cause} ${input.fix}`,
      limit: 3,
      kind: "lesson",
    });
    const repeatOf = prior[0] && prior[0].score.similarity >= 0.45 ? prior[0].memory.id : undefined;
    const content = `Lesson: at step "${input.step}", I should not have ${input.cause}. Fix: ${input.fix}.`;
    const [embedding] = await this.embeddings.embed([content]);
    const record = await this.storeFact(
      {
        userId: input.userId,
        content,
        metadata: {
          kind: "lesson",
          step: input.step,
          cause: input.cause,
          fix: input.fix,
          context: input.context ?? "",
          ...(repeatOf ? { repeatOf } : {}),
        },
      },
      {
        content,
        importance: 0.85,
        kind: "lesson",
        expiresAt: null,
        durationHint: null,
      },
      embedding ?? [],
    );
    this.events.emit({ type: "lesson.recorded", at: nowIso(), id: record.id });
    return record;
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
    const kind = input.kind ?? "fact";
    const scoped = candidates.filter(({ record }) => {
      const lesson = isLesson(record);
      if (kind === "lesson") return lesson;
      if (kind === "any") return true;
      return !lesson;
    });
    const ranked = scoped
      .map(({ record, similarity }) =>
        toHit(record, scoreMemory(record, similarity, this.rankWeights, now), now),
      )
      .sort((a, b) => b.score.total - a.score.total)
      .slice(0, limit);

    for (const hit of ranked) {
      const lastAccessedAt = now;
      await this.storage.update(hit.memory.id, { lastAccessedAt });
      hit.memory.lastAccessedAt = lastAccessedAt;
    }

    this.events.emit({
      type: "memory.searched",
      at: nowIso(now),
      retrieved: ranked.length,
      kinds: factKinds(ranked.map((hit) => factKind(hit.memory))),
    });

    return ranked;
  }

  /** Direct lookup. Does not rank or emit a search event. */
  async get(id: string): Promise<MemoryRecord | null> {
    await this.ensureReady();
    return this.storage.get(id);
  }

  /**
   * Delete one memory, every memory for a user, or memories matching a query.
   * Returns which stores were cleared. Embeddings sit on the primary row.
   */
  async delete(input: DeleteInput): Promise<DeleteResult> {
    await this.ensureReady();

    if (input.id) {
      const existing = await this.storage.get(input.id);
      const removed = await this.storage.delete(input.id);
      const result = deletionReceipt(removed && existing ? [existing] : [], {
        missingTarget: !existing || !removed,
      });
      emitDeletion(this.events, result, {
        type: "delete.locate",
        at: nowIso(),
        matched: result.removed,
        scope: "id",
      });
      return result;
    }

    if (input.query && input.userId) {
      return this.deleteMatching(input.userId, input.query);
    }

    if (input.userId) {
      const result = await this.deleteUserFacts(input.userId);
      emitDeletion(this.events, result, {
        type: "delete.locate",
        at: nowIso(),
        matched: result.removed,
        scope: "user",
      });
      return result;
    }

    throw new Error("delete() requires an id, a userId, or a userId+query");
  }

  /**
   * Conversational forget. Only removes harness memories — never model weights.
   */
  async forget(input: ForgetInput): Promise<DeleteResult> {
    await this.ensureReady();
    if (looksLikeModelUnlearn(input.utterance) && !looksLikeForget(input.utterance)) {
      const result = {
        ...deletionReceipt([]),
        refused:
          "Harness memory only. This cannot change the base model's training or core knowledge.",
      };
      emitDeletion(this.events, result, {
        type: "delete.locate",
        at: nowIso(),
        matched: 0,
        scope: "semantic",
      });
      return result;
    }

    if (input.ids?.length) {
      const records: MemoryRecord[] = [];
      for (const id of input.ids) {
        const existing = await this.storage.get(id);
        const ok = await this.storage.delete(id);
        if (ok && existing && !isLesson(existing)) {
          records.push(existing);
        }
      }
      const result = deletionReceipt(records, { query: "them" });
      emitDeletion(this.events, result, {
        type: "delete.locate",
        at: nowIso(),
        matched: result.removed,
        scope: "id",
      });
      return result;
    }

    const except = exceptFromForget(input.utterance);
    if (except && looksLikeForget(input.utterance)) {
      const result = await this.deleteUserFacts(
        input.userId,
        (record) =>
          factMatchesForgetTopic(record.content, except) ||
          (/\bname\b/i.test(except) && /\bname\b/i.test(record.content)),
      );
      emitDeletion(this.events, result, {
        type: "delete.locate",
        at: nowIso(),
        matched: result.removed,
        scope: "user",
      });
      return { ...result, query: `* except ${except}` };
    }

    const decision = await classifyForget(this.llm, input.utterance);
    if (!decision.forget) {
      const result = deletionReceipt([]);
      emitDeletion(this.events, result, {
        type: "delete.locate",
        at: nowIso(),
        matched: 0,
        scope: "semantic",
      });
      return result;
    }
    if (decision.query === "*") {
      if (input.confirm !== true) {
        const result = { ...deletionReceipt([]), query: "*", needsConfirm: true };
        emitDeletion(this.events, result, {
          type: "delete.locate",
          at: nowIso(),
          matched: 0,
          scope: "wipe",
        });
        return result;
      }
      const result = { ...(await this.deleteUserFacts(input.userId)), query: "*" };
      emitDeletion(this.events, result, {
        type: "delete.locate",
        at: nowIso(),
        matched: result.removed,
        scope: "wipe",
      });
      return result;
    }
    if (!decision.query.trim()) {
      const result = { ...deletionReceipt([]), needsConfirm: true };
      emitDeletion(this.events, result, {
        type: "delete.locate",
        at: nowIso(),
        matched: 0,
        scope: "semantic",
      });
      return result;
    }
    return this.deleteMatching(input.userId, decision.query);
  }

  /** Fade unused memories and drop those that become unimportant. */
  async decay(options: DecayOptions = {}): Promise<number> {
    await this.ensureReady();
    return applyDecay(this.storage, options);
  }

  async close(): Promise<void> {
    await this.storage.close?.();
  }

  async listLessons(userId: string): Promise<MemoryRecord[]> {
    await this.ensureReady();
    return (await this.storage.listByUser(userId)).filter(isLesson);
  }

  async markAskedExpiry(id: string): Promise<void> {
    await this.ensureReady();
    const existing = await this.storage.get(id);
    if (!existing) {
      return;
    }
    await this.storage.update(id, {
      metadata: { ...existing.metadata, askedExpiry: true },
    });
  }

  private async deleteUserFacts(
    userId: string,
    keep?: (record: MemoryRecord) => boolean,
  ): Promise<DeleteResult> {
    const facts = (await this.storage.listByUser(userId)).filter(
      (record) => !isLesson(record) && !keep?.(record),
    );
    for (const record of facts) {
      await this.storage.delete(record.id);
    }
    return deletionReceipt(facts);
  }

  private async deleteMatching(userId: string, query: string): Promise<DeleteResult> {
    const hits = await this.search({ userId, query, limit: 12 });
    const kept = hits.filter(
      (hit) =>
        factMatchesForgetTopic(hit.memory.content, query) &&
        (hit.score.similarity >= 0.35 || hit.score.total >= 0.4),
    );
    const records: MemoryRecord[] = [];
    let failedRemoves = 0;
    for (const hit of kept) {
      const ok = await this.storage.delete(hit.memory.id);
      if (ok) {
        records.push(hit.memory);
      } else {
        failedRemoves += 1;
      }
    }
    const result = deletionReceipt(records, { query, failedRemoves });
    emitDeletion(this.events, result, {
      type: "delete.locate",
      at: nowIso(),
      matched: result.removed,
      scope: "semantic",
    });
    return result;
  }

  private async storeFact(
    input: AddInput,
    fact: ExtractedFact,
    embedding: number[],
  ): Promise<MemoryRecord> {
    const nearby = await this.storage.searchByEmbedding(input.userId, embedding, 5);
    const duplicate = nearby.find((item) => {
      if (isLesson(item.record) !== (fact.kind === "lesson")) {
        return false;
      }
      const a = item.record.content.toLowerCase().replace(/[^a-z\u1200-\u137F]+/g, " ").trim();
      const b = fact.content.toLowerCase().replace(/[^a-z\u1200-\u137F]+/g, " ").trim();
      return item.similarity >= 0.95 || (item.similarity >= 0.88 && a === b);
    });
    if (duplicate) {
      return duplicate.record;
    }
    const decision = await reconcileFact(
      this.llm,
      fact,
      nearby.map((item) => item.record),
    );

    const now = new Date();
    const extra = {
      kind: fact.kind,
      expiresAt: fact.expiresAt,
      durationHint: fact.durationHint,
      ...(input.metadata ?? {}),
    };

    if (decision.action === "update") {
      const previous = await this.storage.get(decision.id);
      const history: MemoryHistoryEntry[] = Array.isArray(previous?.metadata.history)
        ? [...(previous.metadata.history as MemoryHistoryEntry[])]
        : [];
      if (previous) {
        history.push({ at: previous.updatedAt.toISOString(), content: previous.content });
      }

      const [updatedEmbedding] = await this.embeddings.embed([decision.content]);
      await this.storage.update(decision.id, {
        content: decision.content,
        importance: decision.importance,
        metadata: { ...extra, history },
        embedding: updatedEmbedding ?? embedding,
        updatedAt: now,
        lastAccessedAt: now,
      });

      const updated = await this.storage.get(decision.id);
      const record = requireAdapter(updated ?? undefined, `Updated memory missing: ${decision.id}`);
      this.events.emit({
        type: "memory.updated",
        at: nowIso(now),
        id: record.id,
        kind: factKind(record),
      });
      return record;
    }

    const record: MemoryRecord = {
      id: newId(),
      userId: input.userId,
      content: fact.content,
      metadata: extra,
      importance: fact.importance,
      createdAt: now,
      updatedAt: now,
      lastAccessedAt: now,
      embedding,
    };

    await this.storage.insert(record);
    this.events.emit({
      type: "memory.saved",
      at: nowIso(now),
      id: record.id,
      kind: factKind(record),
    });
    this.events.emit({
      type: "knowledge.registered",
      at: nowIso(now),
      id: record.id,
      kind: factKind(record),
    });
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
