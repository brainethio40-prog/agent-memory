import { describe, expect, it } from "vitest";
import { MockLLM } from "../../src/adapters/llm/mock.js";
import { extractFacts } from "../../src/core/extract.js";
import { parseJsonFromLlm } from "../../src/core/json.js";

describe("parseJsonFromLlm", () => {
  it("reads fenced JSON", () => {
    expect(parseJsonFromLlm<{ ok: boolean }>("```json\n{\"ok\":true}\n```")).toEqual({ ok: true });
  });
});

describe("extractFacts", () => {
  it("normalizes importance and drops empty facts", async () => {
    const llm = new MockLLM(() =>
      JSON.stringify([
        { content: "User lives in Berlin", importance: 1.4 },
        { content: "   " },
        { nope: true },
      ]),
    );

    await expect(extractFacts(llm, "moved")).resolves.toEqual([
      {
        content: "User lives in Berlin",
        importance: 1,
        kind: "durable",
        expiresAt: null,
        durationHint: null,
      },
    ]);
  });
});
