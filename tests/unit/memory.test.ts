import { describe, expect, it } from "vitest";
import { MockEmbeddings } from "../../src/adapters/embeddings/mock.js";
import { InMemoryStorage } from "../../src/adapters/storage/memory.js";
import { looksLikeForget, looksLikeForgetTheForget } from "../../src/core/forget.js";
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

describe("forget intent", () => {
  it("treats vault wipes as forget, not follow-up chat", () => {
    expect(looksLikeForget("erase the information i gave you from your memory")).toBe(true);
    expect(looksLikeForget("forget what I told you about tea")).toBe(true);
    expect(looksLikeForget("also don't remember that I said delete those informations too")).toBe(
      false,
    );
    expect(looksLikeForgetTheForget("also don't remember that I said delete those informations too")).toBe(
      true,
    );
    expect(looksLikeForget("then where did you stored this information")).toBe(false);
  });
});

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

  it("updates a contradicted fact and keeps history", async () => {
    const memory = setup();

    await memory.add({ userId: "u1", content: "User: I lives in Paris." });
    await memory.add({ userId: "u1", content: "User: I just moved to Berlin." });

    const hits = await memory.search({ userId: "u1", query: "lives in city", limit: 5 });
    const merged = hits.map((hit) => hit.memory.content).find((text) => /Paris|Berlin/.test(text));

    expect(merged).toMatch(/Paris/);
    expect(merged).toMatch(/Berlin/);
    expect(hits[0]?.memory.metadata.history).toEqual(
      expect.arrayContaining([expect.objectContaining({ content: "User lives in Paris" })]),
    );
    expect(hits[0]?.source.id).toBe(hits[0]?.memory.id);
    await memory.close();
  });

  it("deletes memories by id and by user with a structured result", async () => {
    const memory = setup();
    const [stored] = await memory.add({ userId: "u1", content: "User: I like tea." });
    await memory.add({ userId: "u2", content: "User: I am a nurse." });

    expect(stored).toBeDefined();
    const one = await memory.delete({ id: stored!.id });
    expect(one.removed).toBe(1);
    expect(one.ids).toEqual([stored!.id]);
    expect(one.stores.find((store) => store.name === "embeddings")?.entries).toBe(1);
    expect(await memory.search({ userId: "u1", query: "tea" })).toHaveLength(0);
    expect((await memory.delete({ userId: "u2" })).removed).toBe(1);
    await memory.close();
  });

  it("wipes all memories when the user asks to erase what they gave", async () => {
    const memory = setup();
    await memory.add({ userId: "u1", content: "User: I like tea." });
    await memory.add({ userId: "u1", content: "User: I am a nurse." });
    const result = await memory.forget({
      userId: "u1",
      utterance: "erase the information i gave you from your memory",
    });
    expect(result.removed).toBeGreaterThanOrEqual(2);
    expect(result.query).toBe("*");
    expect(await memory.search({ userId: "u1", query: "tea" })).toHaveLength(0);
    await memory.close();
  });

  it("forgets matching memories from a user utterance", async () => {
    const memory = setup();
    await memory.add({ userId: "u1", content: "User: I like tea." });
    const result = await memory.forget({ userId: "u1", utterance: "forget what I told you about tea" });
    expect(result.removed).toBeGreaterThan(0);
    expect(result.contents.join(" ")).toMatch(/tea/i);
    expect(await memory.search({ userId: "u1", query: "tea" })).toHaveLength(0);
    await memory.close();
  });

  it("stores a lesson and recalls it later", async () => {
    const memory = setup();
    const lesson = await memory.noteLesson({
      userId: "u1",
      step: "fourth request",
      cause: "rewritten a working file",
      fix: "diff the last good version first",
    });
    expect(lesson.metadata.kind).toBe("lesson");
    const hits = await memory.search({ userId: "u1", query: "rewritten a working file" });
    expect(hits[0]?.memory.content).toMatch(/should not have/);
    await memory.close();
  });

  it("marks temporary facts as expired after the given time", async () => {
    const memory = setup();
    await memory.add({
      userId: "u1",
      content: "User: I moved to Bahirdar for now, 2 weeks, expires:2000-01-01T00:00:00.000Z",
    });
    const hits = await memory.search({ userId: "u1", query: "where is the user" });
    expect(hits.some((hit) => hit.expired)).toBe(true);
    await memory.close();
  });

  it("skips storing when the extractor finds nothing durable", async () => {
    const memory = setup();
    const written = await memory.add({ userId: "u1", content: "hello" });
    expect(written).toEqual([]);
    await memory.close();
  });

  it("emits a typed activity stream without private fact text", async () => {
    const events: Array<{ type: string }> = [];
    const memory = setup();
    const stop = memory.on((event) => events.push(event));

    await memory.add({ userId: "u1", content: "User: I like tea." });
    await memory.add({ userId: "u1", content: "User: I lives in Paris." });
    await memory.add({ userId: "u1", content: "User: I just moved to Berlin." });
    await memory.search({ userId: "u1", query: "lives in city", limit: 2 });
    await memory.noteLesson({
      userId: "u1",
      step: "fourth request",
      cause: "rewritten a working file",
      fix: "diff the last good version first",
    });
    const [tea] = await memory.search({ userId: "u1", query: "tea", limit: 1 });
    expect(tea).toBeDefined();
    await memory.delete({ id: tea!.memory.id });

    const types = events.map((event) => event.type);
    expect(types).toEqual(
      expect.arrayContaining([
        "fact.extracted",
        "memory.saved",
        "knowledge.registered",
        "memory.updated",
        "memory.searched",
        "lesson.recorded",
        "delete.locate",
        "delete.store",
        "delete.confirm",
      ]),
    );

    const dump = JSON.stringify(events);
    expect(dump).not.toMatch(/tea|Paris|Berlin|rewritten|diff the last/i);

    const before = events.length;
    stop();
    await memory.add({ userId: "u1", content: "User: I am a nurse." });
    expect(events).toHaveLength(before);
    await memory.close();
  });

  it("also delivers events through config.onEvent", async () => {
    const seen: string[] = [];
    const memory = createMahder({
      llm: createScriptedLLM(),
      embeddings: new MockEmbeddings(),
      storage: new InMemoryStorage(),
      autoDecay: false,
      onEvent: (event) => seen.push(event.type),
    });
    await memory.add({ userId: "u1", content: "User: I like tea." });
    expect(seen).toContain("fact.extracted");
    expect(seen).toContain("memory.saved");
    await memory.close();
  });
});
