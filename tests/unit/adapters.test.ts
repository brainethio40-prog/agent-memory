import { describe, expect, it, vi } from "vitest";
import { OpenAICompatibleEmbeddings } from "../../src/adapters/embeddings/openai-compatible.js";
import { AnthropicLLM } from "../../src/adapters/llm/anthropic.js";
import { OpenAICompatibleLLM } from "../../src/adapters/llm/openai-compatible.js";

describe("OpenAI-compatible adapters", () => {
  it("calls chat completions and embeddings", async () => {
    const fetchFn = vi.fn(async (url: string | URL | Request) => {
      const href = String(url);
      if (href.endsWith("/chat/completions")) {
        return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), {
          status: 200,
        });
      }
      return new Response(
        JSON.stringify({ data: [{ index: 0, embedding: [0.1, 0.2] }] }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const llm = new OpenAICompatibleLLM({
      apiKey: "test",
      baseUrl: "http://localhost:1234/v1",
      fetchFn,
    });
    const embeddings = new OpenAICompatibleEmbeddings({
      apiKey: "test",
      baseUrl: "http://localhost:1234/v1",
      dimensions: 2,
      fetchFn,
    });

    await expect(llm.complete({ prompt: "hi" })).resolves.toBe("ok");
    await expect(embeddings.embed(["hi"])).resolves.toEqual([[0.1, 0.2]]);
  });
});

describe("AnthropicLLM", () => {
  it("reads text blocks from the messages API", async () => {
    const fetchFn = vi.fn(async () => {
      return new Response(JSON.stringify({ content: [{ type: "text", text: "noted" }] }), {
        status: 200,
      });
    }) as unknown as typeof fetch;

    const llm = new AnthropicLLM({ apiKey: "test", fetchFn });
    await expect(llm.complete({ system: "sys", prompt: "hi" })).resolves.toBe("noted");
  });
});
