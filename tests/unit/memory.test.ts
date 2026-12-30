import { describe, expect, it } from "vitest";
import { MockEmbeddings } from "../../src/adapters/embeddings/mock.js";
import { InMemoryStorage } from "../../src/adapters/storage/memory.js";
import { createMahder, createMemory } from "../../src/core/memory.js";
import { createScriptedLLM } from "../helpers/scripted-llm.js";

function setup() {
  return createMahder({
    llm: createScriptedLLM(),
    embeddings: new MockEmbeddings(),
    storage: new InMemoryStorage(),
    autoDecay: false,
  });
}

describe("Memory", () => {
  it("exports createMahder as an alias of createMemory", () => {
    expect(createMahder).toBe(createMemory);
  });

  it("extracts facts on add and recalls the relevant one", async () => {
    const memory = setup();

    await memory.add({ userId: "u1", content: "User: I just moved to Berlin." });
    await memory.add({ userId: "u1", content: "User: I like tea." });

    const hits = await memory.search({
      userId: "u1",
      query: "lives in Berlin",
      limit: 1,
    });

    expect(hits).toHaveLength(1);
    expect(hits[0]?.memory.content).toContain("Berlin");
    await memory.close();
  });

  it("updates a contradicted fact instead of keeping both cities", async () => {
    const memory = setup();

    await memory.add({ userId: "u1", content: "User: I lives in Paris." });
    await memory.add({ userId: "u1", content: "User: I just moved to Berlin." });

    const hits = await memory.search({ userId: "u1", query: "lives in city", limit: 5 });
    const cities = hits.map((hit) => hit.memory.content).filter((text) => text.includes("lives in"));

    expect(cities).toEqual(["User lives in Berlin"]);
    await memory.close();
  });

  it("deletes memories by id and by user", async () => {
    const memory = setup();
    const [stored] = await memory.add({ userId: "u1", content: "User: I like tea." });
    await memory.add({ userId: "u2", content: "User: I am a nurse." });

    expect(stored).toBeDefined();
    expect(await memory.delete({ id: stored!.id })).toBe(1);
    expect(await memory.search({ userId: "u1", query: "tea" })).toHaveLength(0);
    expect(await memory.delete({ userId: "u2" })).toBe(1);
    await memory.close();
  });

  it("skips storing when the extractor finds nothing durable", async () => {
    const memory = setup();
    const written = await memory.add({ userId: "u1", content: "hello" });
    expect(written).toEqual([]);
    await memory.close();
  });
});
