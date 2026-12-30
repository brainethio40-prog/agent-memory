import { OpenAICompatibleLLM, type OpenAICompatibleLLMOptions } from "./openai-compatible.js";

const DEFAULT_GOOGLE_OPENAI_BASE = "https://generativelanguage.googleapis.com/v1beta/openai";
const DEFAULT_GOOGLE_MODEL = "gemini-2.0-flash";

export type GoogleLLMOptions = OpenAICompatibleLLMOptions;

/** Gemini via the OpenAI-compatible endpoint. Pair with any EmbeddingAdapter. */
export class GoogleLLM extends OpenAICompatibleLLM {
  constructor(options: GoogleLLMOptions = {}) {
    super({
      ...options,
      apiKey: options.apiKey ?? process.env.GOOGLE_API_KEY ?? process.env.OPENAI_API_KEY,
      baseUrl: options.baseUrl ?? process.env.OPENAI_BASE_URL ?? DEFAULT_GOOGLE_OPENAI_BASE,
      model: options.model ?? process.env.OPENAI_MODEL ?? DEFAULT_GOOGLE_MODEL,
    });
  }
}
