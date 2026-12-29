import { MockEmbeddings } from "../src/adapters/embeddings/mock.js";
import { InMemoryStorage } from "../src/adapters/storage/memory.js";
import { createMemory } from "../src/core/memory.js";
import { createScriptedLLM } from "../tests/helpers/scripted-llm.js";

const conversation = [
  { day: 1, text: "User: I lives in Paris." },
  { day: 1, text: "User: I like tea." },
  { day: 2, text: "User: I am a nurse." },
  { day: 3, text: "hello" },
  { day: 4, text: "User: I am allergic to peanuts." },
  { day: 5, text: "User: I just moved to Berlin." },
];

const questions = [
  { query: "lives in city", expect: "Berlin" },
  { query: "likes tea", expect: "tea" },
  { query: "works as nurse", expect: "nurse" },
  { query: "allergic to peanuts", expect: "peanuts" },
];

const memory = createMemory({
  llm: createScriptedLLM(),
  embeddings: new MockEmbeddings(),
  storage: new InMemoryStorage(),
  autoDecay: false,
});

for (const turn of conversation) {
  await memory.add({ userId: "bench", content: turn.text, metadata: { day: turn.day } });
}

let hits = 0;
for (const question of questions) {
  const results = await memory.search({ userId: "bench", query: question.query, limit: 3 });
  const recalled = results.some((result) =>
    result.memory.content.toLowerCase().includes(question.expect.toLowerCase()),
  );
  hits += recalled ? 1 : 0;
  console.log(
    `${recalled ? "HIT " : "MISS"} ${question.query} -> ${results.map((r) => r.memory.content).join(" | ")}`,
  );
}

console.log(`Recall accuracy: ${hits}/${questions.length} (${Math.round((hits / questions.length) * 100)}%)`);
await memory.close();
