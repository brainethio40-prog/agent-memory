import { parseJsonFromLlm } from "./json.js";
import { clamp01 } from "./similarity.js";
import type { ExtractedFact, LLMAdapter } from "./types.js";

const EXTRACT_SYSTEM = `You extract durable facts from conversation text for long-term agent memory.
Return JSON only: an array of objects with "content" (short fact) and "importance" (0 to 1).
Keep facts about people, preferences, places, goals, and constraints.
Skip greetings, filler, and one-off chit-chat.
If nothing should be remembered, return [].`;

/** Pull key facts out of raw conversation text with the LLM. */
export async function extractFacts(
  llm: LLMAdapter,
  content: string,
): Promise<ExtractedFact[]> {
  const reply = await llm.complete({
    system: EXTRACT_SYSTEM,
    prompt: `Extract facts from this text:\n\n${content}`,
  });

  const parsed = parseJsonFromLlm<unknown>(reply);
  if (!Array.isArray(parsed)) {
    throw new Error("Fact extractor expected a JSON array");
  }

  return parsed
    .map((item) => normalizeFact(item))
    .filter((fact): fact is ExtractedFact => fact !== null);
}

function normalizeFact(item: unknown): ExtractedFact | null {
  if (!item || typeof item !== "object") {
    return null;
  }

  const record = item as { content?: unknown; importance?: unknown };
  if (typeof record.content !== "string" || record.content.trim() === "") {
    return null;
  }

  const importance =
    typeof record.importance === "number" ? clamp01(record.importance) : 0.5;

  return { content: record.content.trim(), importance };
}
