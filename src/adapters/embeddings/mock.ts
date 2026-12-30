import type { EmbeddingAdapter } from "../../core/types.js";

/**
 * Deterministic bag-of-words embeddings.
 * Shared tokens produce higher cosine similarity, so search tests stay meaningful offline.
 */
export class MockEmbeddings implements EmbeddingAdapter {
  constructor(private readonly size = 32) {}

  dimensions(): number {
    return this.size;
  }

  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((text) => this.embedOne(text));
  }

  private embedOne(text: string): number[] {
    const vector = new Array<number>(this.size).fill(0);
    const tokens = text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

    for (const token of tokens) {
      let hash = 0;
      for (let i = 0; i < token.length; i += 1) {
        hash = (hash * 31 + token.charCodeAt(i)) >>> 0;
      }
      const index = hash % this.size;
      vector[index] = (vector[index] ?? 0) + 1;
    }

    const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
    if (norm === 0) {
      return vector;
    }
    return vector.map((value) => value / norm);
  }
}
