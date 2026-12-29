# agent-memory

Long-term memory for AI agents. Save what the agent learns, recall only what is relevant, and let old facts fade.

## Quick start

```ts
import { createMemory } from "agent-memory";

const memory = createMemory();
await memory.add({ userId: "u1", content: "User: I just moved to Berlin." });
const hits = await memory.search({ userId: "u1", query: "Where does the user live?" });
console.log(hits[0]?.memory.content);
```

Set `OPENAI_API_KEY` first. Point `OPENAI_BASE_URL` at OpenRouter or LM Studio if you use those.

## Install

```bash
pnpm add agent-memory
```

Requires Node.js 22 or newer.

## What it does

- **Remember.** `add()` sends conversation text to an LLM, stores the extracted facts, and embeds them.
- **Recall.** `search()` ranks memories by semantic similarity, recency, and importance.
- **Update.** If a new fact contradicts an old one, the old memory is updated in place.
- **Forget.** `delete()` removes memories. `decay()` lowers unused importance and drops faded facts.

## Adapters

The library is model-agnostic and storage-agnostic.

```ts
import {
  AnthropicLLM,
  createMemory,
  InMemoryStorage,
  OpenAICompatibleEmbeddings,
  OpenAICompatibleLLM,
  SqliteStorage,
} from "agent-memory";

const memory = createMemory({
  llm: new AnthropicLLM(),
  embeddings: new OpenAICompatibleEmbeddings(),
  storage: new SqliteStorage("./agent-memory.db"),
});
```

`OpenAICompatibleLLM` and `OpenAICompatibleEmbeddings` work with OpenAI, OpenRouter, and LM Studio (`http://localhost:1234/v1`).

Use `InMemoryStorage` in tests. The default `createMemory()` store is SQLite at `./agent-memory.db`.

## Environment

Copy `.env.example` to `.env` and fill in the keys you use. Never commit real keys.

## Live demo

Try it in the browser before installing:

**https://playground.hisabselet.com**

Sign in with email or Google. The demo is **Mahder** (ማህደር) — an archive / memory vault. Each account keeps its own memories.

## Playground (local)

```bash
pnpm playground
```

Open `http://127.0.0.1:5178`. Copy `.env.example` to `.env` and set an OpenAI-compatible key. Optional: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `PUBLIC_URL` for Google sign-in.

## Develop

```bash
pnpm install
pnpm lint
pnpm build
pnpm test
pnpm benchmark
pnpm playground
```

Unit tests use a mock LLM and run offline. The integration test talks to LM Studio at `http://localhost:1234/v1` and skips when that server is down.

## License

MIT
