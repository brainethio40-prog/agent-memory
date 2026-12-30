/**
 * Live verification against the LLM in .env.
 * Embeddings use the configured embedding API, or the local hash adapter when
 * OPENAI_EMBEDDING_MODEL is local-hash (DeepSeek has no embeddings endpoint).
 */
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createMahder,
  MockEmbeddings,
  OpenAICompatibleEmbeddings,
  OpenAICompatibleLLM,
  SqliteStorage,
  type EmbeddingAdapter,
  type Memory,
} from "../src/index.js";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");
loadDotEnv(join(root, ".env"));

const PHASE = process.env.VERIFY_PHASE ?? "all";
const DB_PATH = process.env.VERIFY_DB ?? join(root, "scripts", "verify-run.db");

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

function makeEmbeddings(): { adapter: EmbeddingAdapter; label: string } {
  const model = process.env.OPENAI_EMBEDDING_MODEL ?? "";
  if (model === "local-hash" || isDeepSeek()) {
    return {
      adapter: new MockEmbeddings(256),
      label: "local-hash (no remote embedding API on this base URL)",
    };
  }
  return {
    adapter: new OpenAICompatibleEmbeddings({
      apiKey: process.env.OPENAI_API_KEY,
      baseUrl: process.env.OPENAI_BASE_URL,
      model,
      fetchFn: playgroundFetch,
    }),
    label: model,
  };
}

function makeMemory(dbPath: string): Memory {
  const { adapter } = makeEmbeddings();
  return createMahder({
    llm: new OpenAICompatibleLLM({
      apiKey: process.env.OPENAI_API_KEY,
      baseUrl: process.env.OPENAI_BASE_URL,
      model: process.env.OPENAI_MODEL,
      fetchFn: playgroundFetch,
    }),
    embeddings: adapter,
    storage: new SqliteStorage(dbPath),
    autoDecay: false,
  });
}

async function ask(memory: Memory, userId: string, question: string): Promise<string> {
  const hits = await memory.search({ userId, query: question, limit: 6 });
  const block =
    hits.length === 0
      ? "No memories."
      : hits.map((hit) => `- ${hit.memory.content}`).join("\n");
  const llm = new OpenAICompatibleLLM({
    apiKey: process.env.OPENAI_API_KEY,
    baseUrl: process.env.OPENAI_BASE_URL,
    model: process.env.OPENAI_MODEL,
    fetchFn: playgroundFetch,
  });
  return llm.complete({
    system: `Answer from memories only. If the memories do not contain the answer, say "I do not know".
Do not invent facts. Be short.

Memories:
${block}`,
    prompt: question,
  });
}

function pass(name: string, detail: string): void {
  console.log(`PASS  ${name}`);
  console.log(`      ${detail.replace(/\n/g, "\n      ")}`);
}

function fail(name: string, detail: string): void {
  console.log(`FAIL  ${name}`);
  console.log(`      ${detail.replace(/\n/g, "\n      ")}`);
}

async function persistCheck(): Promise<number> {
  const memory = makeMemory(DB_PATH);
  const hits = await memory.search({
    userId: "persist-user",
    query: "What is the secret token?",
    limit: 5,
  });
  await memory.close();
  const blob = hits.map((h) => h.memory.content).join(" | ");
  const ok = /orchid-lake-42/i.test(blob);
  if (ok) pass("persistence", `reopened ${DB_PATH}; found: ${blob}`);
  else fail("persistence", `reopened ${DB_PATH}; contents: ${blob || "(empty)"}`);
  return ok ? 0 : 1;
}

async function main(): Promise<number> {
  if (!process.env.OPENAI_API_KEY) {
    console.error("Missing OPENAI_API_KEY in .env");
    return 1;
  }

  if (PHASE === "persist-check") {
    return persistCheck();
  }

  const { label } = makeEmbeddings();
  console.log(`LLM         ${process.env.OPENAI_MODEL} @ ${process.env.OPENAI_BASE_URL}`);
  console.log(`Embeddings  ${label}`);
  console.log(`Database    ${DB_PATH}\n`);

  try {
    unlinkSync(DB_PATH);
  } catch {
    // fresh file
  }

  let failed = 0;
  const memory = makeMemory(DB_PATH);

  // 1. Recall after many unrelated messages
  const recallUser = "recall-user";
  await memory.add({
    userId: recallUser,
    content: "User: My name is Lidya. I live in Hawassa.",
  });
  for (let i = 1; i <= 20; i += 1) {
    await memory.add({
      userId: recallUser,
      content: `User: Unrelated note ${i}: the weather is fine and I like tea number ${i}.`,
    });
  }
  const recallAnswer = await ask(memory, recallUser, "What is my name and which city do I live in?");
  const recallOk = /lidya/i.test(recallAnswer) && /hawassa/i.test(recallAnswer);
  if (recallOk) pass("recall after 20 unrelated messages", recallAnswer);
  else {
    fail("recall after 20 unrelated messages", recallAnswer);
    failed += 1;
  }

  // 2. Contradiction
  const moveUser = "move-user";
  await memory.add({ userId: moveUser, content: "User: I live in Addis Ababa." });
  await memory.add({ userId: moveUser, content: "User: I moved to Berlin." });
  const cityHits = await memory.search({ userId: moveUser, query: "Where does the user live?", limit: 8 });
  const cityTexts = cityHits.map((h) => h.memory.content);
  const cityAnswer = await ask(memory, moveUser, "Where do I live?");
  const hasBerlin = cityTexts.some((t) => /berlin/i.test(t));
  const hasAddis = cityTexts.some((t) => /addis/i.test(t));
  const updated = hasBerlin && !hasAddis;
  const answerBerlin = /berlin/i.test(cityAnswer) && !/addis/i.test(cityAnswer);
  if (updated && answerBerlin) {
    pass("contradiction", `answer: ${cityAnswer}\nstored: ${cityTexts.join(" | ")}`);
  } else {
    fail(
      "contradiction",
      `answer: ${cityAnswer}\nstored: ${cityTexts.join(" | ")}\nexpected Berlin only, old Addis updated not duplicated`,
    );
    failed += 1;
  }

  // 3. No stored answer
  const unknownUser = "unknown-user";
  const unknownAnswer = await ask(memory, unknownUser, "What is my dog's name?");
  const unknownOk = /do not know|don't know|unknown|no memories|not (told|said)|never/i.test(
    unknownAnswer,
  );
  if (unknownOk) pass("no stored answer", unknownAnswer);
  else {
    fail("no stored answer", unknownAnswer);
    failed += 1;
  }

  // 4. User isolation
  const a = "user-a";
  const b = "user-b";
  await memory.add({ userId: a, content: "User: My secret hobby is glassblowing in Mekelle." });
  const bHits = await memory.search({ userId: b, query: "What is the secret hobby?", limit: 5 });
  const leak = bHits.some((h) => /glassblowing|mekelle/i.test(h.memory.content));
  if (!leak) pass("user isolation", `user-b hits: ${bHits.length} (none leaked)`);
  else {
    fail("user isolation", bHits.map((h) => h.memory.content).join(" | "));
    failed += 1;
  }

  // 5. Amharic store and recall
  const amUser = "amharic-user";
  await memory.add({
    userId: amUser,
    content: "ተጠቃሚ: ስሜ አበበ ነው። በባህር ዳር እኖራለሁ።",
  });
  const amHits = await memory.search({
    userId: amUser,
    query: "ተጠቃሚው የት ይኖራል? ስሙ ማን ነው?",
    limit: 5,
  });
  const amBlob = amHits.map((h) => h.memory.content).join(" | ");
  const amOk = /አበበ/.test(amBlob) && /ባህር ?ዳር/.test(amBlob);
  if (amOk) pass("amharic recall", amBlob);
  else {
    fail("amharic recall", amBlob || "(empty)");
    failed += 1;
  }

  // 6. Persistence across processes
  await memory.add({
    userId: "persist-user",
    content: "User: The secret token is orchid-lake-42.",
  });
  await memory.close();

  const child = spawnSync(
    process.execPath,
    ["--experimental-transform-types", "--import", "./playground/ts-resolve.mjs", "scripts/verify.ts"],
    {
      cwd: root,
      env: { ...process.env, VERIFY_PHASE: "persist-check", VERIFY_DB: DB_PATH },
      encoding: "utf8",
    },
  );
  if (child.stdout) process.stdout.write(child.stdout);
  if (child.stderr) process.stderr.write(child.stderr);
  if (child.status !== 0) failed += 1;

  console.log(`\n${failed === 0 ? "ALL CHECKS PASSED" : `${failed} CHECK(S) FAILED`}`);
  return failed === 0 ? 0 : 1;
}

process.exit(await main());
