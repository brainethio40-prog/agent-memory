import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createMemory,
  MockEmbeddings,
  OpenAICompatibleEmbeddings,
  OpenAICompatibleLLM,
  SqliteStorage,
  type EmbeddingAdapter,
  type Memory,
  type MemoryRecord,
  type SearchResult,
} from "../src/index.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = join(dirname(fileURLToPath(import.meta.url)), "public");
const PORT = Number(process.env.PORT || process.env.PLAYGROUND_PORT) || 5178;
const HOST = process.env.HOST || (process.env.PORT ? "0.0.0.0" : "127.0.0.1");

loadDotEnv(join(root, ".env"));

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
};

type Providers = {
  apiKey: string;
  baseUrl: string;
  chatModel: string;
  embeddingModel: string;
};

const providers: Providers = {
  apiKey: process.env.OPENAI_API_KEY ?? "",
  baseUrl: (process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, ""),
  chatModel: process.env.OPENAI_MODEL ?? "gpt-4o-mini",
  embeddingModel: process.env.OPENAI_EMBEDDING_MODEL ?? "text-embedding-3-small",
};

const storage = new SqliteStorage(join(root, "playground", "playground.db"));
let llm = makeLlm();
let embeddings = makeEmbeddings();
let memory: Memory = createMemory({ llm, embeddings, storage });

const sessions = new Map<string, Array<{ role: "user" | "assistant"; content: string }>>();

function isDeepSeek(): boolean {
  return /deepseek\.com/i.test(providers.baseUrl);
}

function usesLocalEmbeddings(): boolean {
  return isDeepSeek() || providers.embeddingModel === "local-hash";
}

function playgroundFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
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

function makeLlm(): OpenAICompatibleLLM {
  return new OpenAICompatibleLLM({
    apiKey: providers.apiKey || "lm-studio",
    baseUrl: providers.baseUrl,
    model: providers.chatModel,
    fetchFn: playgroundFetch,
  });
}

function makeEmbeddings(): EmbeddingAdapter {
  if (usesLocalEmbeddings()) {
    return new MockEmbeddings(256);
  }
  return new OpenAICompatibleEmbeddings({
    apiKey: providers.apiKey || "lm-studio",
    baseUrl: providers.baseUrl,
    model: providers.embeddingModel,
  });
}

function rebuildMemory(): void {
  llm = makeLlm();
  embeddings = makeEmbeddings();
  memory = createMemory({ llm, embeddings, storage });
}

function loadDotEnv(path: string): void {
  if (!existsSync(path)) return;
  for (const raw of readFileSync(path, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

function json(res: ServerResponse, code: number, body: unknown): void {
  res.writeHead(code, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c as Buffer));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function publicRecord(record: MemoryRecord) {
  return {
    id: record.id,
    content: record.content,
    importance: record.importance,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    lastAccessedAt: record.lastAccessedAt,
  };
}

function publicHit(hit: SearchResult) {
  return {
    memory: publicRecord(hit.memory),
    score: {
      total: hit.score.total,
      similarity: hit.score.similarity,
      recency: hit.score.recency,
      importance: hit.score.importance,
    },
  };
}

function ready(): boolean {
  return Boolean(providers.apiKey) || /localhost|127\.0\.0\.1/.test(providers.baseUrl);
}

function statusBody() {
  return {
    ready: ready(),
    model: providers.chatModel,
    embeddings: usesLocalEmbeddings() ? "local-hash" : providers.embeddingModel,
    baseUrl: providers.baseUrl,
    hasKey: Boolean(providers.apiKey),
  };
}

async function listMemories(userId: string) {
  const all = await storage.listByUser(userId);
  return all.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()).map(publicRecord);
}

async function handleChat(userId: string, message: string) {
  const history = sessions.get(userId) ?? [];
  const recalled = await memory.search({ userId, query: message, limit: 6 });
  const memoryBlock =
    recalled.length === 0
      ? "No long-term memories yet."
      : recalled
          .map((hit, i) => `${i + 1}. ${hit.memory.content} (score ${hit.score.total.toFixed(2)})`)
          .join("\n");

  const transcript = [...history.slice(-12), { role: "user" as const, content: message }]
    .map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.content}`)
    .join("\n");

  const reply = await llm.complete({
    system: `You are Claude, a helpful assistant.
Use recalled facts only as silent context. Answer the user's question directly and naturally.
Never mention memories, scores, that something was stored, or that the user asked you to share it.
Do not add disclaimers like "you asked, so I'm sharing it" or "I won't bring that up unless you ask."
If a fact is relevant, just state it. Be concise.

Recalled facts:
${memoryBlock}`,
    prompt: transcript,
  });

  history.push({ role: "user", content: message }, { role: "assistant", content: reply });
  sessions.set(userId, history.slice(-40));

  const saved = await memory.add({
    userId,
    content: `User: ${message}\nAssistant: ${reply}`,
  });

  return {
    reply,
    recalled: recalled.map(publicHit),
    saved: saved.map(publicRecord),
    memories: await listMemories(userId),
  };
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);

  try {
    if (req.method === "GET" && url.pathname === "/api/status") {
      json(res, 200, statusBody());
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/settings") {
      const payload = JSON.parse(await readBody(req)) as Partial<Providers>;
      if (typeof payload.apiKey === "string") providers.apiKey = payload.apiKey.trim();
      if (typeof payload.baseUrl === "string" && payload.baseUrl.trim()) {
        providers.baseUrl = payload.baseUrl.trim().replace(/\/$/, "");
      }
      if (typeof payload.chatModel === "string" && payload.chatModel.trim()) {
        providers.chatModel = payload.chatModel.trim();
      }
      if (typeof payload.embeddingModel === "string" && payload.embeddingModel.trim()) {
        providers.embeddingModel = payload.embeddingModel.trim();
      }
      rebuildMemory();
      json(res, 200, statusBody());
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/memories") {
      const userId = url.searchParams.get("userId") || "demo-user";
      json(res, 200, { memories: await listMemories(userId) });
      return;
    }

    if (req.method === "DELETE" && url.pathname === "/api/memories") {
      const id = url.searchParams.get("id");
      const userId = url.searchParams.get("userId") || "demo-user";
      if (id) {
        json(res, 200, { removed: await memory.delete({ id }) });
        return;
      }
      const removed = await memory.delete({ userId });
      sessions.delete(userId);
      json(res, 200, { removed });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/decay") {
      const payload = JSON.parse(await readBody(req) || "{}") as { userId?: string };
      const userId = payload.userId?.trim() || "demo-user";
      const faded = await memory.decay({ userId });
      json(res, 200, { faded, memories: await listMemories(userId) });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/chat") {
      if (!ready()) {
        json(res, 503, {
          error: "Add an OpenAI-compatible API key in Settings, or point the base URL at a local server.",
        });
        return;
      }
      const payload = JSON.parse(await readBody(req)) as { userId?: string; message?: string };
      const userId = payload.userId?.trim() || "demo-user";
      const message = payload.message?.trim() ?? "";
      if (!message) {
        json(res, 400, { error: "message is required" });
        return;
      }
      json(res, 200, await handleChat(userId, message));
      return;
    }

    let filePath = url.pathname === "/" ? "/index.html" : url.pathname;
    const abs = join(publicDir, filePath.replace(/^\/+/, ""));
    if (!abs.startsWith(publicDir)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }
    const data = readFileSync(abs);
    res.writeHead(200, { "content-type": MIME[extname(abs)] ?? "application/octet-stream" });
    res.end(data);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.includes("ENOENT")) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    console.error(err);
    json(res, 500, { error: message });
  }
});

await storage.init();

server.listen(PORT, HOST, () => {
  console.log(`Playground:  http://${HOST}:${PORT}`);
  console.log(`Model:       ${providers.chatModel}`);
  console.log(`Ready:       ${ready() ? "yes" : "no — set a key in the UI or in .env"}`);
});
