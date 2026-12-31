# agent-mahder

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![Sponsor](https://img.shields.io/badge/Sponsor-%E2%9D%A4-ea4aaa)](https://github.com/sponsors/brainethio40-prog)

**Mahder** (ማህደር) is an Amharic word for archive or memory vault. This library gives AI agents long-term memory: save what the agent learns, recall only what is relevant, keep a history of changes, and forget for real when asked.

## Quick start

```ts
import { createMahder } from "agent-mahder";

const memory = createMahder();
await memory.add({ userId: "u1", content: "User: I just moved to Berlin." });
const hits = await memory.search({ userId: "u1", query: "Where does the user live?" });
console.log(hits[0]?.memory.content);
console.log(hits[0]?.source.line);
```

`createMemory` is still exported as an alias of `createMahder`.

Set `OPENAI_API_KEY` first. Point `OPENAI_BASE_URL` at OpenRouter, DeepSeek, Google’s OpenAI-compatible Gemini endpoint, or LM Studio if you use those. If the chat host has no embeddings endpoint (DeepSeek), set `OPENAI_EMBEDDING_MODEL=local-hash`.

## Install

```bash
pnpm add agent-mahder
npm install agent-mahder
```

Requires Node.js 22 or newer.

CLI after install:

```bash
mahder add --user u1 "I live in Addis Ababa"
mahder search --user u1 "where do I live"
mahder forget --user u1 "forget what I told you about Addis"
```

## What it does

- **Remember.** `add()` sends conversation text to an LLM, stores the extracted facts, and embeds them.
- **Recall.** `search()` ranks memories by semantic similarity, recency, and importance, and returns a `source` with a human `line` plus technical details (`id`, saved time, kind).
- **History.** If a new fact updates an old one, the earlier wording is kept in `metadata.history` and merged into the text (`was in Addis Ababa; later moved to Bahir Dar`).
- **Time.** Temporary facts can carry `expiresAt` / `durationHint`. After that time, `search()` sets `expired: true` so the agent can answer with uncertainty.
- **Lessons.** `noteLesson({ step, cause, fix })` stores a reflective correction separately from user facts. `search()` skips lessons unless you pass `kind: "lesson"`. Wiping facts does not delete lessons.
- **Forget.** `delete()` and `forget()` remove rows from the primary store **and** the inline embedding on that row. They return a `DeleteResult` with `deletedAt`, per-store counts, and `leftover` if something could not be removed. Wipe-all needs `confirm: true`. This never changes model training.
- **Activity.** Subscribe with `onEvent` or `memory.on()` for a typed event stream (extract, save, search, lesson, delete). Payloads are labels and counts, not fact text.

## On / off comparison

The playground runs the same prompt twice: once with Mahder search+add, once without. Without memory, a new chat does not know your city. With memory, it does.

**https://playground.hisabselet.com** — Memory: ON/OFF and Compare.

## Adapters

The library is model-agnostic and storage-agnostic.

```ts
import {
  AnthropicLLM,
  GoogleLLM,
  createMahder,
  InMemoryStorage,
  OpenAICompatibleEmbeddings,
  OpenAICompatibleLLM,
  SqliteStorage,
} from "agent-mahder";

const memory = createMahder({
  llm: new OpenAICompatibleLLM(), // or AnthropicLLM / GoogleLLM
  embeddings: new OpenAICompatibleEmbeddings(),
  storage: new SqliteStorage("./agent-mahder.db"),
});
```

`OpenAICompatibleLLM` works with OpenAI, OpenRouter, DeepSeek, and LM Studio (`http://localhost:1234/v1`). `GoogleLLM` uses Gemini’s OpenAI-compatible endpoint. Anthropic still needs a separate embedding adapter.

Use `InMemoryStorage` in tests. The default `createMahder()` store is SQLite at `./agent-mahder.db`.

## Forget this

```ts
const result = await memory.forget({
  userId: "u1",
  utterance: "forget what I told you about Bahir Dar",
});
// result.removed, result.stores[], result.deletedAt, result.leftover
```

Wipe-all waits for confirmation:

```ts
await memory.forget({ userId: "u1", utterance: "forget everything", confirm: true });
```

This only deletes harness memory. It cannot change model weights or training data.

## Sources

Every `search()` hit includes `source.line` for UIs (`Remembered from 12 May: lives in Berlin`) and ids/timestamps for a collapsed details view.

## Real deletion

After `delete()` / `forget()`, `get(id)` and `search()` miss the record. Embeddings live on the same row, so they go with it. `cache` and `logs` report 0 entries because this package does not keep those stores.

## Environment

Copy `.env.example` to `.env` and fill in the keys you use. Never commit real keys.

## Live demo

**https://playground.hisabselet.com**

Sign in with email or Google. Each account keeps its own memories. Library lists facts and lessons with a real delete control. Saying “forget what I told you about X” runs the same delete path. “Forget everything” asks for confirmation first. The quiet activity stream is driven by library events, not a fake loop.

Example chips: **push** (tell a fact, or chat so memory can surface), **pull** (ask from memory).

## Playground (local)

```bash
pnpm playground
```

Open `http://127.0.0.1:5178`.

## Develop

```bash
pnpm install
pnpm lint
pnpm build
pnpm test
pnpm benchmark
pnpm playground
```

Unit tests use a mock LLM and run offline.

Live checks against your `.env` model:

```bash
pnpm verify
```

## How it compares

| | Plain chat | agent-mahder |
| --- | --- | --- |
| After you close the tab | The model only has this conversation. | Facts are stored per `userId` in SQLite (or your adapter). |
| Long chats | Early details drop out of the context window. | `search()` pulls the few relevant facts back in. |
| Changed facts | The model may keep both “I live in Addis” and “I moved to Berlin”. | `add()` merges history instead of silently overwriting. |
| Temporary states | The model may still claim you are traveling. | Expired facts are flagged so the agent can be uncertain. |
| Forget | The model can only pretend. | `delete()` / `forget()` remove the row and its embedding and return proof. |
| Other users | Whatever you put in the prompt is visible. | Memories are keyed by `userId`. |
| Cost | No extra calls. | Extra LLM calls for extract/reconcile/forget, plus embeddings on add and search. |

## Amharic and multilingual support

Mahder (ማህደር) is Amharic. Facts can be stored in Amharic, English, or mixed text.

## Sponsors

If Mahder is useful, you can [sponsor the project](https://github.com/sponsors/brainethio40-prog). The **Sponsor** button on this repository comes from `.github/FUNDING.yml`.

## License

MIT
