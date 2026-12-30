import {
  createMahder,
  InMemoryStorage,
  OpenAICompatibleEmbeddings,
  OpenAICompatibleLLM,
} from "../src/index.js";

const baseUrl = process.env.LM_STUDIO_BASE_URL ?? "http://localhost:1234/v1";

const memory = createMahder({
  llm: new OpenAICompatibleLLM({ apiKey: "lm-studio", baseUrl, model: "local-model" }),
  embeddings: new OpenAICompatibleEmbeddings({
    apiKey: "lm-studio",
    baseUrl,
    model: "local-model",
  }),
  storage: new InMemoryStorage(),
});

await memory.add({ userId: "u1", content: "User: I work as a nurse in Berlin." });
console.log(await memory.search({ userId: "u1", query: "What is the user's job?" }));
await memory.close();
