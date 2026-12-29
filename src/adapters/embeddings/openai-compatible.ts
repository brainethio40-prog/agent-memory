import {
  DEFAULT_OPENAI_BASE_URL,
  DEFAULT_OPENAI_EMBEDDING_DIMENSIONS,
  DEFAULT_OPENAI_EMBEDDING_MODEL,
} from "../../core/defaults.js";
import type { EmbeddingAdapter } from "../../core/types.js";

export interface OpenAICompatibleEmbeddingsOptions {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  dimensions?: number;
  fetchFn?: typeof fetch;
}

interface EmbeddingResponse {
  data?: Array<{ embedding?: number[]; index?: number }>;
}

/** Embeddings against any OpenAI-compatible /embeddings endpoint. */
export class OpenAICompatibleEmbeddings implements EmbeddingAdapter {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly size: number;
  private readonly fetchFn: typeof fetch;

  constructor(options: OpenAICompatibleEmbeddingsOptions = {}) {
    this.apiKey = options.apiKey ?? process.env.OPENAI_API_KEY ?? "";
    this.baseUrl = (options.baseUrl ?? process.env.OPENAI_BASE_URL ?? DEFAULT_OPENAI_BASE_URL).replace(
      /\/$/,
      "",
    );
    this.model =
      options.model ?? process.env.OPENAI_EMBEDDING_MODEL ?? DEFAULT_OPENAI_EMBEDDING_MODEL;
    this.size = options.dimensions ?? DEFAULT_OPENAI_EMBEDDING_DIMENSIONS;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  dimensions(): number {
    return this.size;
  }

  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) {
      return [];
    }

    const response = await this.fetchFn(`${this.baseUrl}/embeddings`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: this.model,
        input: texts,
      }),
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Embedding request failed (${response.status}): ${body}`);
    }

    const json = (await response.json()) as EmbeddingResponse;
    const rows = [...(json.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    const vectors = rows.map((row) => row.embedding).filter((row): row is number[] => Array.isArray(row));

    if (vectors.length !== texts.length) {
      throw new Error("Embedding response did not include a vector for every input");
    }

    return vectors;
  }
}
