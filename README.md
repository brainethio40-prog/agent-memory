# agent-mahder

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

**Mahder** (ማህደር) is an Amharic word for archive or memory vault. This library gives AI agents long-term memory: save what the agent learns, recall only what is relevant, and let old facts fade.

## Quick start

```ts
import { createMahder } from "agent-mahder";

const memory = createMahder();
await memory.add({ userId: "u1", content: "User: I just moved to Berlin." });
const hits = await memory.search({ userId: "u1", query: "Where does the user live?" });
console.log(hits[0]?.memory.content);
```

`createMemory` is still exported as an alias of `createMahder`.

Set `OPENAI_API_KEY` first. Point `OPENAI_BASE_URL` at OpenRouter, DeepSeek, or LM Studio if you use those. If the chat host has no embeddings endpoint (DeepSeek), set `OPENAI_EMBEDDING_MODEL=local-hash`.

## Install

```bash
pnpm add agent-mahder
```

```bash
npm install agent-mahder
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
  createMahder,
  InMemoryStorage,
  OpenAICompatibleEmbeddings,
  OpenAICompatibleLLM,
  SqliteStorage,
} from "agent-mahder";

const memory = createMahder({
  llm: new AnthropicLLM(),
  embeddings: new OpenAICompatibleEmbeddings(),
  storage: new SqliteStorage("./agent-mahder.db"),
});
```

`OpenAICompatibleLLM` and `OpenAICompatibleEmbeddings` work with OpenAI, OpenRouter, and LM Studio (`http://localhost:1234/v1`).

Use `InMemoryStorage` in tests. The default `createMahder()` store is SQLite at `./agent-mahder.db`.

## Environment

Copy `.env.example` to `.env` and fill in the keys you use. Never commit real keys.

## Live demo

Try it in the browser before installing:

**https://playground.hisabselet.com**

Sign in with email or Google. The demo is **Mahder** (ማህደር). Each account keeps its own memories. You can turn memory off, or compare a chat without memory next to a chat with Mahder.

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

Live checks against your `.env` model:

```bash
pnpm verify
```

## How it compares

| | Plain chat | agent-mahder |
| --- | --- | --- |
| After you close the tab | The model only has this conversation. | Facts are stored per `userId` in SQLite (or your adapter). |
| Long chats | Early details drop out of the context window. | `search()` pulls the few relevant facts back in. |
| Changed facts | The model may keep both “I live in Addis” and “I moved to Berlin”. | `add()` asks the LLM to update the old memory in place. |
| Other users | Whatever you put in the prompt is visible. | Memories are keyed by `userId`; one user cannot search another’s store. |
| Cost | No extra calls. | Extra LLM calls for extract/reconcile, plus embeddings on add and search. |

## Amharic and multilingual support

Mahder (ማህደር) is Amharic. Facts can be stored in Amharic, English, or mixed text. The LLM extractor keeps the language of the source; embeddings score overlap of Unicode tokens (or your embedding model).

Live check with DeepSeek (`pnpm verify`): stored `አበበ` / `ባህር ዳር` and recalled both. PASS.

## License

MIT
