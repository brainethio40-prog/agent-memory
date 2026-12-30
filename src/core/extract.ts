import { parseJsonFromLlm } from "./json.js";
import { clamp01 } from "./similarity.js";
import type { ExtractedFact, FactKind, LLMAdapter } from "./types.js";

const EXTRACT_SYSTEM = `You extract durable facts from conversation text for long-term agent memory.
Return JSON only: an array of objects:
{"content":"short fact","importance":0.8,"kind":"durable","expiresAt":null,"durationHint":null}

kind is "durable" for lasting identity, preferences, and history.
kind is "temporary" for travel, current location, short plans, or moods.
For temporary facts set durationHint (e.g. "2-3 weeks") and expiresAt as ISO 8601 when the user named an end time; otherwise expiresAt is null.
Keep facts about people, preferences, places, goals, constraints, and corrections.
Skip greetings, filler, one-off chit-chat, and talk about deleting/forgetting memories or how the assistant works.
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

  const record = item as {
    content?: unknown;
    importance?: unknown;
    kind?: unknown;
    expiresAt?: unknown;
    durationHint?: unknown;
  };
  if (typeof record.content !== "string" || record.content.trim() === "") {
    return null;
  }

  const importance =
    typeof record.importance === "number" ? clamp01(record.importance) : 0.5;

  const kind: FactKind =
    record.kind === "temporary" || record.kind === "lesson" ? record.kind : "durable";

  const expiresAt =
    typeof record.expiresAt === "string" && record.expiresAt.trim() !== ""
      ? record.expiresAt.trim()
      : null;
  const durationHint =
    typeof record.durationHint === "string" && record.durationHint.trim() !== ""
      ? record.durationHint.trim()
      : null;

  return { content: record.content.trim(), importance, kind, expiresAt, durationHint };
}
