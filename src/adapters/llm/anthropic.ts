import {
  DEFAULT_ANTHROPIC_BASE_URL,
  DEFAULT_ANTHROPIC_MODEL,
  DEFAULT_ANTHROPIC_VERSION,
} from "../../core/defaults.js";
import type { LLMAdapter } from "../../core/types.js";

export interface AnthropicLLMOptions {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  fetchFn?: typeof fetch;
}

interface AnthropicResponse {
  content?: Array<{ type?: string; text?: string }>;
}

/**
 * Anthropic Messages API.
 * Pair this with a separate EmbeddingAdapter; Anthropic does not ship embeddings here.
 */
export class AnthropicLLM implements LLMAdapter {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly fetchFn: typeof fetch;

  constructor(options: AnthropicLLMOptions = {}) {
    this.apiKey = options.apiKey ?? process.env.ANTHROPIC_API_KEY ?? "";
    this.baseUrl = (options.baseUrl ?? DEFAULT_ANTHROPIC_BASE_URL).replace(/\/$/, "");
    this.model = options.model ?? process.env.ANTHROPIC_MODEL ?? DEFAULT_ANTHROPIC_MODEL;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  async complete(input: { system?: string; prompt: string }): Promise<string> {
    if (!this.apiKey) {
      throw new Error("AnthropicLLM requires ANTHROPIC_API_KEY or options.apiKey");
    }

    const response = await this.fetchFn(`${this.baseUrl}/messages`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": DEFAULT_ANTHROPIC_VERSION,
      },
      body: JSON.stringify({
        model: this.model,
        max_tokens: 1024,
        temperature: 0,
        ...(input.system ? { system: input.system } : {}),
        messages: [{ role: "user", content: input.prompt }],
      }),
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Anthropic request failed (${response.status}): ${body}`);
    }

    const json = (await response.json()) as AnthropicResponse;
    const text = json.content?.find((block) => block.type === "text")?.text;
    if (!text) {
      throw new Error("Anthropic response did not include text content");
    }
    return text;
  }
}
