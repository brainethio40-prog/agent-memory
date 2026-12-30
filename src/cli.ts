#!/usr/bin/env node
import { createMahder } from "./core/memory.js";

function arg(name: string, fallback = ""): string {
  const index = process.argv.indexOf(name);
  if (index < 0) {
    return fallback;
  }
  return process.argv[index + 1] ?? fallback;
}

function restAfter(command: string): string {
  const index = process.argv.indexOf(command);
  const parts = process.argv.slice(index + 1).filter((part) => !part.startsWith("--"));
  return parts.join(" ").trim();
}

const command = process.argv[2] ?? "help";
const userId = arg("--user", "default");
const memory = createMahder();

try {
  if (command === "add") {
    const content = restAfter("add");
    const saved = await memory.add({ userId, content });
    console.log(JSON.stringify(saved.map((row) => ({ id: row.id, content: row.content })), null, 2));
  } else if (command === "search") {
    const query = restAfter("search");
    const hits = await memory.search({ userId, query });
    console.log(
      JSON.stringify(
        hits.map((hit) => ({
          content: hit.memory.content,
          savedAt: hit.source.savedAt,
          expired: hit.expired,
          score: hit.score.total,
        })),
        null,
        2,
      ),
    );
  } else if (command === "forget") {
    const utterance = restAfter("forget");
    console.log(JSON.stringify(await memory.forget({ userId, utterance }), null, 2));
  } else if (command === "delete") {
    const id = arg("--id");
    console.log(JSON.stringify(await memory.delete(id ? { id } : { userId }), null, 2));
  } else {
    console.log(`mahder <add|search|forget|delete> [--user id] [--id memory-id] <text>
Requires OPENAI_API_KEY (or OPENAI_BASE_URL for a local server).`);
  }
} finally {
  await memory.close();
}
