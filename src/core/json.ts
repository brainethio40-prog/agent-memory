/** Parse JSON from an LLM reply, including fenced ```json blocks. */
export function parseJsonFromLlm<T>(text: string): T {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() ?? trimmed;

  try {
    return JSON.parse(candidate) as T;
  } catch {
    const start = candidate.indexOf("[") >= 0 && (candidate.indexOf("{") < 0 || candidate.indexOf("[") < candidate.indexOf("{"))
      ? candidate.indexOf("[")
      : candidate.indexOf("{");
    const endArray = candidate.lastIndexOf("]");
    const endObject = candidate.lastIndexOf("}");
    const end = Math.max(endArray, endObject);

    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1)) as T;
    }

    throw new Error(`Could not parse JSON from LLM response: ${text}`);
  }
}
