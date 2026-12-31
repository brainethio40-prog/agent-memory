import {
  DEFAULT_OPENAI_BASE_URL,
  DEFAULT_OPENAI_MODEL,
} from "../../core/defaults.js";
import type { LLMAdapter } from "../../core/types.js";

export interface OpenAICompatibleLLMOptions {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  fetchFn?: typeof fetch;
}

interface ChatCompletionResponse {
  choices?: Array<{ message?: { content?: string | null } }>;
}

/**
 * Chat completions against any OpenAI-compatible server:
 * OpenAI, OpenRouter, LM Studio, and similar.
 */
export class OpenAICompatibleLLM implements LLMAdapter {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly fetchFn: typeof fetch;

  constructor(options: OpenAICompatibleLLMOptions = {}) {
    this.apiKey = options.apiKey ?? process.env.OPENAI_API_KEY ?? "";
    this.baseUrl = (options.baseUrl ?? process.env.OPENAI_BASE_URL ?? DEFAULT_OPENAI_BASE_URL).replace(
      /\/$/,
      "",
    );
    this.model = options.model ?? process.env.OPENAI_MODEL ?? DEFAULT_OPENAI_MODEL;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  async complete(input: { system?: string; prompt: string }): Promise<string> {
    const messages = [
      ...(input.system ? [{ role: "system", content: input.system }] : []),
      { role: "user", content: input.prompt },
    ];

    const payload: Record<string, unknown> = {
      model: this.model,
      temperature: 0,
      messages,
    };
    if (/deepseek\.com/i.test(this.baseUrl)) {
      payload.thinking = { type: "disabled" };
    }

    const response = await this.postWithRetry(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}),
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`LLM request failed (${response.status}): ${body}`);
    }

    const json = (await response.json()) as ChatCompletionResponse;
    const content = json.choices?.[0]?.message?.content;
    if (!content) {
      throw new Error("LLM response did not include message content");
    }
    return content;
  }

  private async postWithRetry(url: string, init: RequestInit): Promise<Response> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await this.fetchFn(url, init);
      } catch (err) {
        lastError = err;
        const timedOut = /ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|fetch failed/i.test(String(err));
        if (!timedOut || attempt === 2) {
          throw new Error(
            timedOut
              ? "The chat model timed out. Try sending the message again."
              : err instanceof Error
                ? err.message
                : String(err),
            { cause: err },
          );
        }
        await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }
}
