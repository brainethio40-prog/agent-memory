import { parseJsonFromLlm } from "./json.js";
import type { LLMAdapter } from "./types.js";

const FORGET_SYSTEM = `You classify whether the user wants harness memory deleted.
This skill can only remove stored memories. It cannot change a model's training or core knowledge.
Return JSON only:
{"forget":false}
or
{"forget":true,"query":"short search phrase for the facts to remove"}
If they say forget everything about them, use query "*".
If they are not asking to forget stored facts, forget is false.
If they only want you to stop talking about a previous delete request, forget is false.`;

/** Talk about deleting/remembering, not a durable user fact. */
export function looksLikeMemoryMeta(text: string): boolean {
  return /\b(from (your |my )?memory|stored memor|forget what|erase (the |all )?information|removed \d+|consider it unsaid|cannot delete|delete option|own ability|own harness|harness memory|i('ve| have) removed|no longer (have|appears)|trip fact|forgotten)\b/i.test(
    text,
  );
}

/** User wants the assistant to drop the *fact that they asked to forget*, not run delete again. */
export function looksLikeForgetTheForget(utterance: string): boolean {
  return /\b((don't|do not) remember that i (said|asked)|(forget|don't mention) (that )?i (asked|said).*(delete|forget|erase|remove)|forget (that )?you deleted|don't remember that i said delete)\b/i.test(
    utterance,
  );
}

export function looksLikeForget(utterance: string): boolean {
  if (looksLikeForgetTheForget(utterance)) {
    return false;
  }
  return (
    /\bforget what i (told|gave) you\b/i.test(utterance) ||
    /\bforget about\b/i.test(utterance) ||
    /\b(erase|wipe|unlearn|forget|remove|delete) (all |everything |this |that |the |my )?(information|info|memories|facts?|what)\b/i.test(
      utterance,
    ) ||
    /\b(remove|erase|delete) .*(from your memory)\b/i.test(utterance) ||
    /\b(wipe|clear) (my |the |all )?memor/i.test(utterance) ||
    /\berase the information i gave\b/i.test(utterance)
  );
}

/** Follow-up after a miss, e.g. speech-to-text “department” → “Bahir Dar trip”. */
export function looksLikeForgetClarification(utterance: string): boolean {
  return (
    /\b(i (said|meant)|i see the)\b/i.test(utterance) ||
    /\bnot \w+[, ]+(i )?(see|mean|said)\b/i.test(utterance) ||
    /\bthe .{0,40}\btrip\b/i.test(utterance)
  );
}

/** User asks where harness memory physically lives. */
export function looksLikeVaultQuestion(utterance: string): boolean {
  return /\b(where (did you|do you|is).{0,80}(stored?|keeping|held|saved)|which (database|store|library|index)|from the (library|database|index|structure)|how (do you|is it) (store|delete))\b/i.test(
    utterance,
  );
}

const STOP = new Set([
  "user",
  "lives",
  "live",
  "likes",
  "like",
  "this",
  "that",
  "with",
  "from",
  "have",
  "been",
  "went",
  "just",
  "later",
  "moved",
]);

/** Distinctive words from deleted facts, for redacting the chat sent to the model. */
export function forgottenTokens(contents: string[]): string[] {
  const tokens = new Set<string>();
  for (const row of contents) {
    for (const raw of row.toLowerCase().match(/[a-z\u1200-\u137F]{4,}/g) ?? []) {
      if (!STOP.has(raw)) tokens.add(raw);
    }
  }
  return [...tokens];
}

export function redactForgotten(text: string, tokens: string[]): string {
  let next = text;
  for (const token of tokens) {
    if (token.length < 4) continue;
    next = next.replace(new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "[forgotten]");
  }
  return next;
}

export function isWipeAll(utterance: string): boolean {
  if (/\babout\b/i.test(utterance) && !/\b(everything|all)\b/i.test(utterance)) {
    return false;
  }
  return (
    /\b(forget|erase|wipe|clear|unlearn|delete)\b[\s\S]{0,80}\b(everything|all (of )?(my |the )?(information|facts|memories|data))\b/i.test(
      utterance,
    ) ||
    /\b(erase|forget|wipe) (the information i gave|what i (told|gave) you)\b/i.test(utterance) ||
    /\b(wipe|clear) (my |the |all )?memor/i.test(utterance)
  );
}

/** User asked to change the base model's training — out of scope for harness memory. */
export function looksLikeModelUnlearn(utterance: string): boolean {
  return /\b(training data|you were trained|base model|model weights|pretrained|core knowledge)\b/i.test(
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
