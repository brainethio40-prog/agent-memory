import { parseJsonFromLlm } from "./json.js";
import type { LLMAdapter } from "./types.js";

const FORGET_SYSTEM = `You classify whether the user wants harness memory deleted.
This skill can only remove stored memories. It cannot change a model's training or core knowledge.
Return JSON only:
{"forget":false}
or
{"forget":true,"query":"short search phrase for the facts to remove"}
If they say forget everything about them, use query "*".
If they name a topic, query is ONLY that topic (e.g. "moving to Harar"). Do not add their name or home city.
If they say "this information" without a topic, but the message quotes a fact, query is that quoted fact.
If there is no topic and no quoted fact, query is "".
If they are not asking to forget stored facts, forget is false.
If they only want you to stop talking about a previous delete request, forget is false.`;

/** Talk about deleting/remembering, not a durable user fact. */
export function looksLikeMemoryMeta(text: string): boolean {
  return /\b(from (your |my )?memory|stored memor|forget what|erase (the |all )?information|removed \d+|consider it unsaid|cannot delete|delete option|own ability|own harness|harness memory|i('ve| have) removed|no longer (have|appears)|trip fact|forgotten|keep (just|only) (your |my )?name|not stored|removed from memory|on file)\b/i.test(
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
  if (exceptFromForget(utterance) && /\b(forget|delete|erase|remove|wipe)\b/i.test(utterance)) {
    return true;
  }
  const hasAction = /\b(forget|delete|erase|remove|wipe|unlearn|clear)\b/i.test(utterance);
  const hasObject =
    /\b(informations?|info|memor(?:y|ies)|facts?|everything|them|those)\b/i.test(utterance) ||
    /\b(forget|delete|erase|remove|wipe) (every|all|about|it|this|that)\b/i.test(utterance) ||
    /\bwhat i (told|gave) you\b/i.test(utterance) ||
    /\bkeep only (my )?name\b/i.test(utterance);
  return hasAction && hasObject;
}

export function looksLikeForgetThem(utterance: string): boolean {
  return /\bforget (them|those|it)\b/i.test(utterance);
}

/** "except my name" → "name". */
export function exceptFromForget(utterance: string): string | null {
  const match = utterance.match(/\bexcept(?: for)? (?:my )?([a-z][a-z ]{0,40})$/i);
  const topic = match?.[1]?.trim();
  return topic ? topic : null;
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
  "name",
  "named",
  "about",
  "information",
  "memory",
  "vault",
  "stored",
  "remembered",
  "december",
  "noted",
]);

const BOILER =
  /\b(okay|please|now|just|consider|unsaid|remove|forget|erase|delete|unlearn|this|that|the|information|info|facts?|memor(?:y|ies)|from your (?:memory|vault)|remembered from[^:]*:)\b/gi;

export function topicFromForget(utterance: string): string {
  const remembered = utterance.match(/remembered from[^:]+:\s*(.+)/i);
  if (remembered?.[1]?.trim()) {
    return remembered[1].trim();
  }
  const about = utterance.match(/\b(?:about|regarding)\s+(.+)/i);
  const raw = about?.[1] ?? utterance;
  return raw.replace(BOILER, " ").replace(/\s+/g, " ").trim();
}

function termVariants(term: string): string[] {
  const base = term.replace(/ing$/, "e").replace(/ied$/, "y").replace(/ed$/, "").replace(/s$/, "");
  return [...new Set([term, base, term.replace(/ing$/, "")])];
}

export function topicTerms(topic: string): string[] {
  return [
    ...new Set(
      (topic.toLowerCase().match(/[a-z\u1200-\u137F]{3,}/g) ?? []).filter((term) => !STOP.has(term)),
    ),
  ];
}

/** True only when the stored fact is about the named forget topic. */
export function factMatchesForgetTopic(content: string, topic: string): boolean {
  const terms = topicTerms(topic);
  if (terms.length === 0) {
    return false;
  }
  const hay = content.toLowerCase();
  const hit = (term: string) => termVariants(term).some((variant) => variant.length >= 3 && hay.includes(variant));
  const required = terms.filter((term) => term.length >= 5);
  if (required.length > 0) {
    return required.every(hit);
  }
  return terms.every(hit);
}

/** Distinctive words from deleted facts, skipping words that still exist in kept facts. */
export function forgottenTokens(contents: string[], kept: string[] = []): string[] {
  const keep = new Set<string>();
  for (const row of kept) {
    for (const raw of row.toLowerCase().match(/[a-z\u1200-\u137F]{4,}/g) ?? []) {
      keep.add(raw);
    }
  }
  const tokens = new Set<string>();
  for (const row of contents) {
    for (const raw of row.toLowerCase().match(/[a-z\u1200-\u137F]{4,}/g) ?? []) {
      if (!STOP.has(raw) && !keep.has(raw)) tokens.add(raw);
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

/** Drop hide-tokens the user just restated, or that still exist in kept facts. */
export function activeForgottenTokens(
  tokens: string[],
  keptText: string,
  utterance: string,
): string[] {
  const live = `${keptText} ${utterance}`.toLowerCase();
  return tokens.filter((token) => token.length >= 4 && !live.includes(token.toLowerCase()));
}

export function stripForgottenMarkers(text: string): string {
  return text.replace(/\s*\[forgotten\]/gi, "").replace(/[ \t]{2,}/g, " ").trim();
}

export function isWipeAll(utterance: string): boolean {
  if (exceptFromForget(utterance)) {
    return false;
  }
  if (/\babout\b/i.test(utterance) && !/\b(everything|all)\b/i.test(utterance)) {
    return false;
  }
  return (
    /\b(forget|erase|wipe|clear|unlearn|delete|remove)\b[\s\S]{0,80}\b(everything|every|all)\b/i.test(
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

  const heuristic = topicFromForget(utterance);

  try {
    const reply = await llm.complete({
      system: FORGET_SYSTEM,
      prompt: utterance,
    });
    const parsed = parseJsonFromLlm<{ forget?: boolean; query?: string }>(reply);
    if (parsed.forget === true) {
      const query = typeof parsed.query === "string" ? parsed.query.trim() : "";
      if (query === "*") {
        return { forget: true, query: heuristic || "" };
      }
      return { forget: true, query: topicFromForget(query || heuristic) };
    }
  } catch {
    // Heuristic still deletes; the LLM is only for scoping the query.
  }

  return { forget: true, query: heuristic };
}
