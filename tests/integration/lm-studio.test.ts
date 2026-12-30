import { describe, expect, it } from "vitest";
import { OpenAICompatibleEmbeddings } from "../../src/adapters/embeddings/openai-compatible.js";
import { OpenAICompatibleLLM } from "../../src/adapters/llm/openai-compatible.js";
import { InMemoryStorage } from "../../src/adapters/storage/memory.js";
import { createMahder } from "../../src/core/memory.js";

const baseUrl = process.env.LM_STUDIO_BASE_URL ?? "http://localhost:1234/v1";

async function lmStudioAvailable(): Promise<boolean> {
  try {
    const response = await fetch(`${baseUrl}/models`);
    return response.ok;
  } catch {
    return false;
  }
}

describe("LM Studio integration", () => {
  it("extracts and recalls a fact against a local server", async (ctx) => {
    if (!(await lmStudioAvailable())) {
      ctx.skip();
      return;
    }

    const llm = new OpenAICompatibleLLM({
      apiKey: "lm-studio",
      baseUrl,
      model: process.env.OPENAI_MODEL ?? "local-model",
    });
    const embeddings = new OpenAICompatibleEmbeddings({
      apiKey: "lm-studio",
      baseUrl,
      model: process.env.OPENAI_EMBEDDING_MODEL ?? "local-model",
    });

    const memory = createMahder({
      llm,
      embeddings,
      storage: new InMemoryStorage(),
      autoDecay: false,
    });

    const written = await memory.add({
      userId: "local",
      content: "User: I just moved to Berlin and I like tea.",
    });
    expect(written.length).toBeGreaterThan(0);

    const hits = await memory.search({
      userId: "local",
      query: "Where does the user live?",
      limit: 3,
    });
    expect(hits.length).toBeGreaterThan(0);
    await memory.close();
  });
});
