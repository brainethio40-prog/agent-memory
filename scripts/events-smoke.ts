/**
 * Subscribe to the core event stream, then save / search / delete once.
 * Prints event types and counts only — never memory text.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createMahder,
  InMemoryStorage,
  MockEmbeddings,
  OpenAICompatibleEmbeddings,
  OpenAICompatibleLLM,
  type EmbeddingAdapter,
  type MemoryEvent,
} from "../src/index.js";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");
loadDotEnv(join(root, ".env"));

function loadDotEnv(path: string): void {
  if (!existsSync(path)) return;
  for (const raw of readFileSync(path, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

function isDeepSeek(): boolean {
  return /deepseek\.com/i.test(process.env.OPENAI_BASE_URL ?? "");
}

function playgroundFetch(input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> {
  if (isDeepSeek() && init?.body && typeof init.body === "string") {
    try {
      const payload = JSON.parse(init.body) as Record<string, unknown>;
      if (!("thinking" in payload)) {
        payload.thinking = { type: "disabled" };
        init = { ...init, body: JSON.stringify(payload) };
      }
    } catch {
      // keep original body
    }
  }
  return fetch(input, init);
}

function makeEmbeddings(): EmbeddingAdapter {
  const model = process.env.OPENAI_EMBEDDING_MODEL ?? "";
  if (model === "local-hash" || isDeepSeek()) {
    return new MockEmbeddings(256);
  }
  return new OpenAICompatibleEmbeddings({
    apiKey: process.env.OPENAI_API_KEY,
    baseUrl: process.env.OPENAI_BASE_URL,
    model,
    fetchFn: playgroundFetch,
  });
}

function printSummary(events: MemoryEvent[]): void {
  const counts = new Map<string, number>();
  for (const event of events) {
    counts.set(event.type, (counts.get(event.type) ?? 0) + 1);
  }
  console.log("sequence");
  for (const event of events) {
    console.log(`  ${event.type}`);
  }
  console.log("counts");
  for (const type of [...counts.keys()].sort()) {
    console.log(`  ${type}  ${counts.get(type)}`);
  }
  console.log(`total  ${events.length}`);
}

async function main(): Promise<number> {
  if (!process.env.OPENAI_API_KEY) {
    console.error("Missing OPENAI_API_KEY in .env");
    return 1;
  }

  const events: MemoryEvent[] = [];
  const memory = createMahder({
    llm: new OpenAICompatibleLLM({
      apiKey: process.env.OPENAI_API_KEY,
      baseUrl: process.env.OPENAI_BASE_URL,
      model: process.env.OPENAI_MODEL,
      fetchFn: playgroundFetch,
    }),
    embeddings: makeEmbeddings(),
    storage: new InMemoryStorage(),
    autoDecay: false,
    onEvent: (event) => events.push(event),
  });

  const [saved] = await memory.add({
    userId: "event-smoke",
    content: "User: I live in Addis Ababa.",
  });
  await memory.search({ userId: "event-smoke", query: "where does the user live", limit: 3 });
  if (saved) {
    await memory.delete({ id: saved.id });
  }

  await memory.close();
  printSummary(events);
  return saved ? 0 : 1;
}

process.exit(await main());
