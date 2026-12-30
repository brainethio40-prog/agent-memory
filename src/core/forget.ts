import { parseJsonFromLlm } from "./json.js";
import type { LLMAdapter } from "./types.js";

const FORGET_SYSTEM = `You classify whether the user wants harness memory deleted.
This skill can only remove stored memories. It cannot change a model's training or core knowledge.
Return JSON only:
{"forget":false}
or
{"forget":true,"query":"short search phrase for the facts to remove"}
If they say forget everything about them, use query "*".
If they are not asking to forget, forget is false.`;

export function looksLikeForget(utterance: string): boolean {
  return /\b(forget|unlearn|erase|wipe|clear|delete (that|this|what|the|my|it)|don't remember|do not remember|never happened|from your memory)\b/i.test(
    utterance,
  );
}

export function isWipeAll(utterance: string): boolean {
  return /\b(everything|all (of )?(the )?(information|facts|memories|data)|from your memory|what i (told|gave) you|information i gave)\b/i.test(
    utterance,
  );
}

export async function classifyForget(
  llm: LLMAdapter,
  utterance: string,
): Promise<{ forget: boolean; query: string }> {
  if (!looksLikeForget(utterance)) {
    return { forget: false, query: "" };
  }

  if (isWipeAll(utterance)) {
    return { forget: true, query: "*" };
  }

  try {
    const reply = await llm.complete({
      system: FORGET_SYSTEM,
      prompt: utterance,
    });
    const parsed = parseJsonFromLlm<{ forget?: boolean; query?: string }>(reply);
    if (parsed.forget === true) {
      const query = typeof parsed.query === "string" ? parsed.query.trim() : "";
      return { forget: true, query: query || utterance };
    }
  } catch {
    // Heuristic still deletes; the LLM is only for scoping the query.
  }

  const about = utterance.match(/\b(?:about|regarding)\s+(.+)$/i);
  return { forget: true, query: about?.[1]?.trim() || utterance };
}
