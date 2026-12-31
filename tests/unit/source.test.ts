import { describe, expect, it } from "vitest";
import { formatSavedOn, formatSourceLine } from "../../src/core/source.js";

describe("source lines", () => {
  it("formats a human citation without ids or scores", () => {
    const line = formatSourceLine({
      content: "User lives in Berlin",
      savedAt: "2026-05-12T08:00:00.000Z",
    });
    expect(line).toBe("Remembered from 12 May: lives in Berlin");
    expect(line).not.toMatch(/score|uuid|similarity/i);
  });

  it("includes the year when the fact is from another year", () => {
    expect(formatSavedOn("2024-05-12T00:00:00.000Z", new Date("2026-01-01T00:00:00.000Z"))).toBe(
      "12 May 2024",
    );
  });
});
