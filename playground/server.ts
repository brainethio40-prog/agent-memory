import { setDefaultResultOrder } from "node:dns";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

setDefaultResultOrder("ipv4first");
import { existsSync, readFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createMahder,
  durationHint,
  forgottenTokens,
  isLesson,
  isWipeAll,
  exceptFromForget,
  looksLikeForget,
  looksLikeForgetClarification,
  looksLikeForgetThem,
  looksLikeForgetTheForget,
  looksLikeMemoryMeta,
  looksLikeModelUnlearn,
  looksLikeVaultQuestion,
  redactForgotten,
  MockEmbeddings,
  OpenAICompatibleEmbeddings,
  OpenAICompatibleLLM,
  shouldAskExpiry,
  SqliteStorage,
  uncertaintyLine,
  type DeleteResult,
  type EmbeddingAdapter,
  type Memory,
  type MemoryEvent,
  type MemoryRecord,
  type SearchResult,
} from "../src/index.js";
import { AuthStore } from "./auth.js";
import { ChatStore } from "./chats.js";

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
const chats = new ChatStore(join(root, "playground", "chats.db"));
const llm = makeLlm();
const embeddings = makeEmbeddings();
const memory: Memory = createMahder({ llm, embeddings, storage });

const sessions = new Map<string, Array<{ role: "user" | "assistant"; content: string }>>();
type SessionMeta = {
  askedExpiry: string[];
  pendingWipe: boolean;
  pendingForget: boolean;
  forgottenTokens: string[];
  lastIds: string[];
};

const sessionMeta = new Map<string, SessionMeta>();

function emptyMeta(): SessionMeta {
  return {
    askedExpiry: [],
    pendingWipe: false,
    pendingForget: false,
    forgottenTokens: [],
    lastIds: [],
  };
}

async function withActivity<T>(fn: () => Promise<T>): Promise<{ value: T; activity: MemoryEvent[] }> {
  const activity: MemoryEvent[] = [];
  const stop = memory.on((event) => activity.push(event));
  try {
    return { value: await fn(), activity };
  } finally {
    stop();
  }
}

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
    kind: record.metadata.kind ?? "durable",
    expiresAt: record.metadata.expiresAt ?? null,
    durationHint: record.metadata.durationHint ?? null,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    lastAccessedAt: record.lastAccessedAt,
  };
}

function publicHit(hit: SearchResult) {
  return {
    memory: publicRecord(hit.memory),
    expired: hit.expired,
    uncertainty: hit.expired ? uncertaintyLine(hit.memory) : null,
    source: {
      line: hit.source.line,
      savedAt: hit.source.savedAt,
      kind: hit.source.kind,
      details: {
        id: hit.source.id,
        kind: hit.source.kind,
        savedAt: hit.source.savedAt,
      },
    },
  };
}

function looksLikeCorrection(text: string): boolean {
  return /\b(you were wrong|that was wrong|don't do that|do not do that|you should not have|that was a mistake)\b/i.test(
    text,
  );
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
  return all
    .filter((record) => !isLesson(record))
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
    .map(publicRecord);
}

async function listLessons(userId: string) {
  return (await memory.listLessons(userId)).map(publicRecord);
}

async function handleChat(
  userId: string,
  message: string,
  options: { memoryEnabled: boolean; lane: string; chatId?: string },
) {
  const persistChat = options.lane === "main";
  let chatId = options.chatId;
  if (persistChat) {
    if (chatId && !chats.get(userId, chatId)) chatId = undefined;
    if (!chatId) chatId = chats.create(userId).id;
  }
  const sessionKey = persistChat && chatId ? `${userId}:chat:${chatId}` : `${userId}:${options.lane}`;
  const history = persistChat && chatId
    ? chats.history(userId, chatId)
    : (sessions.get(sessionKey) ?? []);
  const meta = sessionMeta.get(sessionKey) ?? emptyMeta();

  async function finish(
    reply: string,
    extra: Record<string, unknown>,
    persist = true,
  ) {
    if (persist && persistChat && chatId) chats.append(userId, chatId, message, reply);
    else if (persist) {
      history.push({ role: "user", content: message }, { role: "assistant", content: reply });
      sessions.set(sessionKey, history.slice(-40));
    }
    sessionMeta.set(sessionKey, meta);
    return {
      reply,
      chatId,
      chats: persistChat ? chats.list(userId) : [],
      memoryEnabled: true,
      recalled: [],
      saved: [],
      memories: await listMemories(userId),
      lessons: await listLessons(userId),
      activity: extra.activity ?? [],
      ...extra,
    };
  }

  async function applyForget(utterance: string, confirm?: boolean, ids?: string[]) {
    const { value: deletion, activity } = await withActivity(() =>
      memory.forget({ userId, utterance, confirm, ids }),
    );
    if (deletion.needsConfirm) {
      meta.pendingForget = true;
      return finish(
        "Which fact should I remove? Name the topic in a few words (for example “moving to Harar”). I will not wipe the whole vault.",
        { forgot: false, deletion, activity },
      );
    }
    if (deletion.removed > 0) {
      meta.pendingForget = false;
      meta.lastIds = [];
      const kept = (await listMemories(userId)).map((row) => row.content);
      meta.forgottenTokens = forgottenTokens(deletion.contents, kept);
    } else {
      meta.pendingForget = true;
    }
    const names = deletion.contents
      .slice(0, 3)
      .map((row) => `“${row.slice(0, 80)}”`)
      .join("; ");
    const more = deletion.removed > 3 ? ` (+${deletion.removed - 3} more)` : "";
    const reply = deletion.removed
      ? `Okay, consider it unsaid. Removed ${deletion.removed} ${deletion.removed === 1 ? "memory" : "memories"}${names ? `: ${names}${more}` : ""}.`
      : "I did not find a stored fact matching that topic. Other facts (name, home city) are still in the vault. Name the topic again if you want a different one gone.";
    return finish(reply, { forgot: Boolean(deletion.removed), deletion, activity });
  }

  if (options.memoryEnabled && looksLikeVaultQuestion(message)) {
    const reply =
      "Personal facts for this account live in the Mahder vault (SQLite) on the playground server. Open Library to see every stored row and delete one. A real forget removes that row and its embedding. I cannot change the base model's training.";
    return finish(reply, { forgot: false, deletion: null });
  }

  if (options.memoryEnabled && looksLikeForgetTheForget(message)) {
    const kept = history.filter(
      (row) => !looksLikeForget(row.content) && !looksLikeMemoryMeta(row.content),
    );
    sessions.set(sessionKey, kept);
    const reply = "Okay. I will not bring that up.";
    return finish(reply, { forgot: true, deletion: null });
  }

  if (
    options.memoryEnabled &&
    meta.pendingWipe &&
    /^(yes|y|confirm|ok|okay|do it)\b/i.test(message.trim())
  ) {
    meta.pendingWipe = false;
    return applyForget("erase the information i gave you from your memory", true);
  }

  if (options.memoryEnabled && meta.pendingWipe && /^(no|cancel|stop|don't)\b/i.test(message.trim())) {
    meta.pendingWipe = false;
    return finish("Okay. I left the vault as it is.", { forgot: false, deletion: null });
  }

  if (options.memoryEnabled && looksLikeModelUnlearn(message) && !looksLikeForget(message)) {
    const reply =
      "I can only delete facts stored in this harness. I cannot change the base model's training or core knowledge.";
    return finish(reply, { forgot: false, deletion: { refused: "model-training" } });
  }

  if (options.memoryEnabled && /\bforget\b/i.test(message) && exceptFromForget(message)) {
    return applyForget(message);
  }

  if (options.memoryEnabled && looksLikeForget(message)) {
    if (looksLikeForgetThem(message)) {
      if (!meta.lastIds.length) {
        return finish(
          "Which facts? Name the topic, or ask something first so I have rows to remove.",
          { forgot: false, deletion: null },
        );
      }
      return applyForget(message, false, meta.lastIds);
    }
    if (isWipeAll(message)) {
      meta.pendingWipe = true;
      const reply =
        "This will remove every stored personal fact in the vault (not lessons, and not the base model). Reply yes to confirm.";
      return finish(reply, { forgot: false, needsConfirm: true, deletion: null });
    }
    return applyForget(message);
  }

  if (options.memoryEnabled && meta.pendingForget && looksLikeForgetClarification(message)) {
    return applyForget(`forget what I told you about ${message}`);
  }

  const { value: turn, activity } = await withActivity(async () => {
    if (options.memoryEnabled && looksLikeCorrection(message)) {
      await memory.noteLesson({
        userId,
        step: "user correction",
        cause: "the previous approach the user rejected",
        fix: message.slice(0, 240),
        context: message,
      });
    }

    const greeting = /^(hi|hello|hey|yo|sup|good (morning|afternoon|evening))\b[.!?]*$/i.test(
      message.trim(),
    );
    const casual = !/\?/.test(message) && message.split(/\s+/).length < 18;
    const rawRecalled =
      options.memoryEnabled && !greeting
        ? await memory.search({ userId, query: message, limit: 3 })
        : [];
    const recalled = rawRecalled.filter((hit) => !looksLikeMemoryMeta(hit.memory.content));
    const lessons = looksLikeCorrection(message)
      ? await memory.search({ userId, query: message, limit: 3, kind: "lesson" })
      : [];
    const memoryBlock =
      recalled.length === 0
        ? "No relevant long-term memories for this turn. Answer with your own knowledge."
        : recalled
            .map((hit, i) => {
              const hint = durationHint(hit.memory);
              const body = hit.expired ? uncertaintyLine(hit.memory) : hit.memory.content;
              return `${i + 1}. ${hit.expired ? "EXPIRED. " : ""}${body}${hint ? ` (${hint})` : ""}`;
            })
            .join("\n");

    const keptText = recalled.map((hit) => hit.memory.content).join(" ").toLowerCase();
    const hideTokens = meta.forgottenTokens.filter((token) => !keptText.includes(token));
    const transcript = [...history.slice(-12), { role: "user" as const, content: message }]
      .map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${redactForgotten(m.content, hideTokens)}`)
      .join("\n");

    const early = history.length < 4;
    const pendingExpiry = recalled.filter((hit) => shouldAskExpiry(hit.memory));
    const mayAsk = early && pendingExpiry.length > 0;
    const now = new Date();
    const clock = now.toLocaleString("en-US", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    });
    const repeatLesson = lessons[0]?.memory.metadata.repeatOf
      ? "This looks like a repeat of an earlier lesson. Apply the stored fix."
      : lessons[0]
        ? `Earlier lesson: I should not have ${String(lessons[0].memory.metadata.cause ?? "")}. Fix: ${String(lessons[0].memory.metadata.fix ?? "")}.`
        : "";

    const system = options.memoryEnabled
      ? `You are Mahder (ማህደር), a capable assistant. Stored memories are extra context, not a cage.
Current date and time: ${clock}
- For personal details (name, city, preferences), use recalled facts if they exist. If they do not, say you do not have that stored — one short line, then still help with anything else. Do not mention that the user asked you to delete things unless they ask how forgetting works.
- For general questions (today's date, language, ideas, how-to), answer with your own knowledge. Empty memory does not mean you cannot answer.
- Never refuse a normal question because the user asked you to forget personal facts.
- Do not dump a list of memories on a greeting. Greet briefly.
- If a recalled fact is marked EXPIRED, answer with honest uncertainty about that fact only.
- Do not invent personal facts the user did not tell you. Never mention scores, ids, or similarity.
- Never claim you deleted or will ignore a memory. Only the harness can delete. If Recalled facts still name a place or plan, that remaining fact is true — answer from it. Forgetting a move does not erase a job or shop location that is still listed below.
- Personal facts live in the Mahder Library (SQLite vault). You can tell the user to open Library. Do not say you cannot see storage.
${casual ? "- The user did not ask a question. If one stored fact is clearly relevant, mention it once (push). Do not dump a list." : "- Answer the question. You may pull stored facts that match it."}
${mayAsk ? `You may ask once when this temporary state ends: ${pendingExpiry[0]?.memory.content}` : "Do not ask extra questions."}
${repeatLesson}
Be concise. You are Mahder, not any other assistant brand.

Recalled facts:
${memoryBlock}`
      : `You are a helpful assistant with no long-term memory of past chats.
Current date and time: ${clock}
Answer general questions with your own knowledge. Do not invent personal facts about this user.
Be concise. You are Mahder, not any other assistant brand.`;

    const reply = await llm.complete({
      system,
      prompt: transcript,
    });

    if (mayAsk && pendingExpiry[0]) {
      meta.askedExpiry.push(pendingExpiry[0].memory.id);
      await memory.markAskedExpiry(pendingExpiry[0].memory.id);
    }

    const persist =
      options.memoryEnabled &&
      !looksLikeForget(message) &&
      !looksLikeMemoryMeta(message) &&
      !looksLikeMemoryMeta(reply);
    const saved = persist
      ? await memory.add({
          userId,
          content: `User: ${message}\nAssistant: ${reply}`,
        })
      : [];

    return { reply, recalled, saved };
  });

  if (persistChat && chatId) {
    chats.append(userId, chatId, message, turn.reply);
  } else {
    history.push({ role: "user", content: message }, { role: "assistant", content: turn.reply });
    sessions.set(sessionKey, history.slice(-40));
  }
  meta.lastIds = turn.recalled.map((hit) => hit.memory.id);
  sessionMeta.set(sessionKey, meta);

  return {
    reply: turn.reply,
    chatId,
    chats: persistChat ? chats.list(userId) : [],
    memoryEnabled: options.memoryEnabled,
    recalled: turn.recalled.map(publicHit),
    saved: turn.saved.map(publicRecord),
    memories: options.memoryEnabled ? await listMemories(userId) : [],
    lessons: options.memoryEnabled ? await listLessons(userId) : [],
    activity,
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
      json(res, 200, { memories: await listMemories(me.id), lessons: await listLessons(me.id) });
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
        const { value: deletion, activity } = await withActivity(async () => {
          const deletion: DeleteResult = await memory.delete({ id });
          return deletion;
        });
        json(res, 200, {
          deletion,
          activity,
          memories: await listMemories(me.id),
          lessons: await listLessons(me.id),
        });
        return;
      }
      const { value: deletion, activity } = await withActivity(() => memory.delete({ userId: me.id }));
      for (const key of [...sessions.keys()]) {
        if (key === me.id || key.startsWith(`${me.id}:`)) sessions.delete(key);
      }
      json(res, 200, { deletion, activity, memories: [], lessons: await listLessons(me.id) });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/lessons") {
      const me = auth.userFromRequest(req);
      if (!me) {
        json(res, 401, { error: "Sign in required" });
        return;
      }
      json(res, 200, { lessons: await listLessons(me.id) });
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

    if (req.method === "GET" && url.pathname === "/api/chats") {
      const me = auth.userFromRequest(req);
      if (!me) {
        json(res, 401, { error: "Sign in required" });
        return;
      }
      json(res, 200, { chats: chats.list(me.id) });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/chats") {
      const me = auth.userFromRequest(req);
      if (!me) {
        json(res, 401, { error: "Sign in required" });
        return;
      }
      json(res, 200, { chat: chats.create(me.id), chats: chats.list(me.id) });
      return;
    }

    const chatOne = url.pathname.match(/^\/api\/chats\/([^/]+)$/);
    if (chatOne && req.method === "GET") {
      const me = auth.userFromRequest(req);
      if (!me) {
        json(res, 401, { error: "Sign in required" });
        return;
      }
      const found = chats.get(me.id, chatOne[1] ?? "");
      if (!found) {
        json(res, 404, { error: "Chat not found" });
        return;
      }
      json(res, 200, found);
      return;
    }

    if (chatOne && req.method === "DELETE") {
      const me = auth.userFromRequest(req);
      if (!me) {
        json(res, 401, { error: "Sign in required" });
        return;
      }
      json(res, 200, { ok: chats.remove(me.id, chatOne[1] ?? ""), chats: chats.list(me.id) });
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
        chatId?: string;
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
          chatId: payload.chatId?.trim() || undefined,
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
