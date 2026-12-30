import { parseJsonFromLlm } from "./json.js";
import type { LLMAdapter, MemoryRecord } from "./types.js";

export type ReconcileDecision =
  | { action: "insert" }
  | { action: "update"; id: string; content: string; importance: number };

const RECONCILE_SYSTEM = `You maintain a user's long-term memory.
A new fact may update an older fact when they are about the same topic.
Never drop earlier states. Merge history into one sentence.
Example: old "User lives in Addis Ababa" + new "moved to Bahir Dar"
becomes "User was in Addis Ababa; later moved to Bahir Dar".
Only the user can introduce a change. Do not invent moves they did not state.
Return JSON only:
{"action":"insert"}
or
{"action":"update","id":"<existing id>","content":"<merged fact with history>","importance":0.8}`;

/**
 * Ask the LLM whether a new fact should update an existing memory.
 * If there are no nearby memories, insert.
 */
export async function reconcileFact(
  llm: LLMAdapter,
  fact: { content: string; importance: number },
  candidates: MemoryRecord[],
): Promise<ReconcileDecision> {
  if (candidates.length === 0) {
    return { action: "insert" };
  }

  const existing = candidates
    .map((record) => `- id=${record.id} importance=${record.importance} :: ${record.content}`)
    .join("\n");

  const reply = await llm.complete({
    system: RECONCILE_SYSTEM,
    prompt: `New fact: ${fact.content}\nImportance: ${fact.importance}\n\nExisting memories:\n${existing}`,
  });

  const parsed = parseJsonFromLlm<{
    action?: string;
    id?: string;
    content?: string;
    importance?: number;
  }>(reply);

  if (parsed.action === "update" && typeof parsed.id === "string") {
    const match = candidates.find((record) => record.id === parsed.id);
    if (!match) {
      return { action: "insert" };
    }

    return {
      action: "update",
      id: match.id,
      content: typeof parsed.content === "string" && parsed.content.trim() !== ""
        ? parsed.content.trim()
        : fact.content,
      importance:
        typeof parsed.importance === "number" ? parsed.importance : fact.importance,
    };
  }

  return { action: "insert" };
}
