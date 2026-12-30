import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createMahder,
  MockEmbeddings,
  OpenAICompatibleEmbeddings,
  OpenAICompatibleLLM,
  SqliteStorage,
  type EmbeddingAdapter,
  type Memory,
  type MemoryRecord,
  type SearchResult,
} from "../src/index.js";
import { AuthStore } from "./auth.js";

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
const auth = new AuthStore(join(root, "playground", "accounts.db"));
const llm = makeLlm();
const embeddings = makeEmbeddings();
const memory: Memory = createMahder({ llm, embeddings, storage });

const sessions = new Map<string, Array<{ role: "user" | "assistant"; content: string }>>();

function isDeepSeek(): boolean {
  return /deepseek\.com/i.test(providers.baseUrl);
}

function usesLocalEmbeddings(): boolean {
  return isDeepSeek() || providers.embeddingModel === "local-hash";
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
  const cookies = res.getHeader("Set-Cookie");
  const headers: Record<string, string | number | string[]> = {
    "content-type": "application/json; charset=utf-8",
  };
  if (cookies) headers["Set-Cookie"] = cookies as string | string[];
  res.writeHead(code, headers);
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

async function handleChat(
  userId: string,
  message: string,
  options: { memoryEnabled: boolean; lane: string },
) {
  const sessionKey = `${userId}:${options.lane}`;
  const history = sessions.get(sessionKey) ?? [];
  const recalled = options.memoryEnabled
    ? await memory.search({ userId, query: message, limit: 6 })
    : [];
  const memoryBlock =
    recalled.length === 0
      ? "No long-term memories yet."
      : recalled
          .map((hit, i) => `${i + 1}. ${hit.memory.content} (score ${hit.score.total.toFixed(2)})`)
          .join("\n");

  const transcript = [...history.slice(-12), { role: "user" as const, content: message }]
    .map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.content}`)
    .join("\n");

  const system = options.memoryEnabled
    ? `You are Mahder (ማህደር), a helpful personal assistant with long-term memory.
Use recalled facts only as silent context. Answer the user's question directly and naturally.
Never mention memories, scores, that something was stored, or that the user asked you to share it.
Do not add disclaimers like "you asked, so I'm sharing it" or "I won't bring that up unless you ask."
If a fact is relevant, just state it. Be concise. You are Mahder, not any other assistant brand.

Recalled facts:
${memoryBlock}`
    : `You are a helpful assistant with no long-term memory.
You have never met this user before this conversation.
Use only the current conversation. Do not invent personal facts.
If something was not said in this conversation, say you do not know.
Be concise. You are Mahder, not any other assistant brand.`;

  const reply = await llm.complete({
    system,
    prompt: transcript,
  });

  history.push({ role: "user", content: message }, { role: "assistant", content: reply });
  sessions.set(sessionKey, history.slice(-40));

  const saved = options.memoryEnabled
    ? await memory.add({
        userId,
        content: `User: ${message}\nAssistant: ${reply}`,
      })
    : [];

  return {
    reply,
    memoryEnabled: options.memoryEnabled,
    recalled: recalled.map(publicHit),
    saved: saved.map(publicRecord),
    memories: options.memoryEnabled ? await listMemories(userId) : [],
  };
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);

  try {
    if (req.method === "GET" && url.pathname === "/api/status") {
      json(res, 200, { ...statusBody(), google: auth.googleEnabled(), product: "Mahder" });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/me") {
      const me = auth.userFromRequest(req);
      if (!me) {
        json(res, 401, { error: "Sign in required" });
        return;
      }
      json(res, 200, me);
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/auth/register") {
      const payload = JSON.parse(await readBody(req)) as { email?: string; password?: string; name?: string };
      const user = await auth.register(payload.email ?? "", payload.password ?? "", payload.name ?? "");
      auth.createSession(user.id, res, isSecure(req));
      json(res, 200, user);
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/auth/login") {
      const payload = JSON.parse(await readBody(req)) as { email?: string; password?: string };
      const user = await auth.login(payload.email ?? "", payload.password ?? "");
      auth.createSession(user.id, res, isSecure(req));
      json(res, 200, user);
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/auth/logout") {
      auth.clearSession(req, res);
      json(res, 200, { ok: true });
      return;
    }

    if (req.method === "GET" && url.pathname === "/auth/google") {
      if (!auth.googleEnabled()) {
        res.writeHead(302, { location: "/?error=google" });
        res.end();
        return;
      }
      const state = crypto.randomUUID();
      res.setHeader("Set-Cookie", `mahder_oauth=${state}; HttpOnly; Path=/; Max-Age=600; SameSite=Lax`);
      res.writeHead(302, { location: auth.googleAuthUrl(req, state) });
      res.end();
      return;
    }

    if (req.method === "GET" && url.pathname === "/auth/google/callback") {
      const code = url.searchParams.get("code") ?? "";
      const profile = await auth.googleProfile(req, code);
      const user = await auth.upsertGoogle(profile);
      auth.createSession(user.id, res, isSecure(req));
      res.writeHead(302, { location: "/" });
      res.end();
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/memories") {
      const me = auth.userFromRequest(req);
      if (!me) {
        json(res, 401, { error: "Sign in required" });
        return;
      }
      json(res, 200, { memories: await listMemories(me.id) });
      return;
    }

    if (req.method === "DELETE" && url.pathname === "/api/memories") {
      const me = auth.userFromRequest(req);
      if (!me) {
        json(res, 401, { error: "Sign in required" });
        return;
      }
      const id = url.searchParams.get("id");
      if (id) {
        json(res, 200, { removed: await memory.delete({ id }) });
        return;
      }
      const removed = await memory.delete({ userId: me.id });
      for (const key of [...sessions.keys()]) {
        if (key === me.id || key.startsWith(`${me.id}:`)) sessions.delete(key);
      }
      json(res, 200, { removed });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/decay") {
      const me = auth.userFromRequest(req);
      if (!me) {
        json(res, 401, { error: "Sign in required" });
        return;
      }
      const faded = await memory.decay({ userId: me.id });
      json(res, 200, { faded, memories: await listMemories(me.id) });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/chat") {
      const me = auth.userFromRequest(req);
      if (!me) {
        json(res, 401, { error: "Sign in required" });
        return;
      }
      if (!ready()) {
        json(res, 503, {
          error: "The demo is not connected to a model yet.",
        });
        return;
      }
      const payload = JSON.parse(await readBody(req)) as {
        message?: string;
        memoryEnabled?: boolean;
        lane?: string;
      };
      const message = payload.message?.trim() ?? "";
      if (!message) {
        json(res, 400, { error: "message is required" });
        return;
      }
      json(
        res,
        200,
        await handleChat(me.id, message, {
          memoryEnabled: payload.memoryEnabled !== false,
          lane: payload.lane?.trim() || "main",
        }),
      );
      return;
    }

    const filePath = url.pathname === "/" ? "/index.html" : url.pathname;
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
    const authFail =
      /email|password|account|sign-in|Google/i.test(message) && !message.includes("ENOENT");
    if (authFail) {
      json(res, 400, { error: message });
      return;
    }
    console.error(err);
    json(res, 500, { error: message });
  }
});

function isSecure(req: IncomingMessage): boolean {
  return (req.headers["x-forwarded-proto"] as string) === "https" || Boolean(process.env.PUBLIC_URL?.startsWith("https"));
}

await storage.init();

server.listen(PORT, HOST, () => {
  console.log(`Playground:  http://${HOST}:${PORT}`);
  console.log(`Model:       ${providers.chatModel}`);
  console.log(`Ready:       ${ready() ? "yes" : "no — set a key in the UI or in .env"}`);
});
