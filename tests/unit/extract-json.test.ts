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

  it("keeps weeks instead of years when the user said weeks", async () => {
    const llm = new MockLLM(() =>
      JSON.stringify([
        {
          content: "User plans to move to Harar in 2-3 years",
          importance: 0.8,
          kind: "temporary",
          durationHint: "2-3 years",
        },
      ]),
    );
    const facts = await extractFacts(llm, "I have a plan to move to harar in 2-to-3 weeks from now");
    expect(facts[0]?.content).toMatch(/weeks/);
    expect(facts[0]?.content).not.toMatch(/years/);
    expect(facts[0]?.durationHint).toBe("2-3 weeks");
  });
});
