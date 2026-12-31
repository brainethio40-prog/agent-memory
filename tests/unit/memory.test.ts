import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MockEmbeddings } from "../../src/adapters/embeddings/mock.js";
import { InMemoryStorage } from "../../src/adapters/storage/memory.js";
import { SqliteStorage } from "../../src/adapters/storage/sqlite.js";
import {
  exceptFromForget,
  factMatchesForgetTopic,
  activeForgottenTokens,
  forgottenTokens,
  isWipeAll,
  looksLikeForget,
  looksLikeForgetClarification,
  looksLikeForgetTheForget,
  looksLikeModelUnlearn,
  looksLikeVaultQuestion,
  stripForgottenMarkers,
  topicFromForget,
} from "../../src/core/forget.js";
import { uncertaintyLine } from "../../src/core/time.js";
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
    expect(looksLikeForget("okay remove the information about the department")).toBe(true);
    expect(looksLikeForget("forget them")).toBe(true);
    expect(looksLikeForget("forget everything about me except my name")).toBe(true);
    expect(looksLikeForget("ok forget every information about me except my name")).toBe(true);
    expect(looksLikeForget("delete all my informations")).toBe(true);
    expect(looksLikeForget("delete all")).toBe(true);
    expect(isWipeAll("delete all my informations")).toBe(true);
    expect(isWipeAll("forget all my informations")).toBe(true);
    expect(
      activeForgottenTokens(["aymen", "egypt", "jordan"], "", "my name is aymen ahmedin in ethiopia"),
    ).toEqual(["egypt", "jordan"]);
    expect(stripForgottenMarkers("You told me your name is [forgotten] [forgotten]")).toBe(
      "You told me your name is",
    );
    expect(exceptFromForget("ok forget every information about me except my name")).toBe("name");
    expect(isWipeAll("forget everything about me except my name")).toBe(false);
    expect(exceptFromForget("forget everything about me except my name")).toBe("name");
    expect(looksLikeForgetClarification("I said not Department I see the Border trip")).toBe(true);
    expect(looksLikeForgetClarification("not that only you have")).toBe(false);
    expect(looksLikeVaultQuestion("where did you store this information")).toBe(true);
    expect(looksLikeVaultQuestion("where did you store this kind of information")).toBe(true);
    expect(topicFromForget("now forget about i am moving to harar")).toMatch(/moving to harar/i);
    expect(factMatchesForgetTopic("User plans to move to Harar in 2-3 weeks", "moving to harar")).toBe(
      true,
    );
    expect(factMatchesForgetTopic("User's name is Aymen Ahmedin", "moving to harar")).toBe(false);
    expect(factMatchesForgetTopic("User lives in Addis Ababa", "moving to harar")).toBe(false);
    expect(
      forgottenTokens(
        ["Plans to move to Egypt in 2-3 years"],
        ["Aymen plans to open a car maintenance shop in Egypt"],
      ),
    ).not.toContain("egypt");
    expect(isWipeAll("forget what I told you about tea")).toBe(false);
    expect(isWipeAll("erase the information i gave you from your memory")).toBe(true);
    expect(looksLikeModelUnlearn("forget your training data about cities")).toBe(true);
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
    expect(hits[0]?.source.line).toMatch(/^Remembered from /);
    expect(hits[0]?.source.line).not.toMatch(/score|id=/i);
    await memory.close();
  });

  it("deletes memories by id and by user with a structured result", async () => {
    const memory = setup();
    const [stored] = await memory.add({ userId: "u1", content: "User: I like tea." });
    await memory.add({ userId: "u2", content: "User: I am a nurse." });

    expect(stored).toBeDefined();
    expect(await memory.get(stored!.id)).not.toBeNull();
    const one = await memory.delete({ id: stored!.id });
    expect(one.removed).toBe(1);
    expect(one.ids).toEqual([stored!.id]);
    expect(one.leftover).toBe(false);
    expect(one.ok).toBe(true);
    expect(one.deletedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(one.stores.find((store) => store.name === "embeddings")?.entries).toBe(1);
    expect(one.stores.find((store) => store.name === "primary")?.cleared).toBe(true);
    expect(await memory.get(stored!.id)).toBeNull();
    expect(await memory.search({ userId: "u1", query: "tea" })).toHaveLength(0);
    expect((await memory.delete({ userId: "u2" })).removed).toBe(1);
    await memory.close();
  });

  it("says leftover when a targeted id is already gone", async () => {
    const memory = setup();
    const missing = await memory.delete({ id: "00000000-0000-4000-8000-000000000000" });
    expect(missing.removed).toBe(0);
    expect(missing.ok).toBe(false);
    expect(missing.leftover).toBe(true);
    expect(missing.stores.find((store) => store.name === "primary")?.cleared).toBe(false);
    await memory.close();
  });

  it("cannot be found by search or get after sqlite delete", async () => {
    const dir = mkdtempSync(join(tmpdir(), "agent-mahder-"));
    const storage = new SqliteStorage(join(dir, "delete.db"));
    const memory = createMahder({
      llm: createScriptedLLM(),
      embeddings: new MockEmbeddings(),
      storage,
      autoDecay: false,
    });
    const [stored] = await memory.add({ userId: "u1", content: "User: I like tea." });
    expect(stored).toBeDefined();
    const embedding = [...stored!.embedding];
    const result = await memory.delete({ id: stored!.id });

    expect(result.ok).toBe(true);
    expect(result.leftover).toBe(false);
    expect(result.stores.map((store) => store.name)).toEqual([
      "primary",
      "embeddings",
      "cache",
      "logs",
    ]);
    expect(await memory.get(stored!.id)).toBeNull();
    expect(await storage.get(stored!.id)).toBeNull();
    expect(await memory.search({ userId: "u1", query: "tea" })).toHaveLength(0);
    const vectorHits = await storage.searchByEmbedding("u1", embedding, 5);
    expect(vectorHits.map((hit) => hit.record.id)).not.toContain(stored!.id);
    await memory.close();
  });

  it("wipes all memories when the user asks to erase what they gave", async () => {
    const memory = setup();
    await memory.add({ userId: "u1", content: "User: I like tea." });
    await memory.add({ userId: "u1", content: "User: I am a nurse." });
    const pending = await memory.forget({
      userId: "u1",
      utterance: "erase the information i gave you from your memory",
    });
    expect(pending.needsConfirm).toBe(true);
    expect(pending.removed).toBe(0);
    expect(await memory.search({ userId: "u1", query: "tea" }).then((hits) => hits.length)).toBeGreaterThan(
      0,
    );

    const result = await memory.forget({
      userId: "u1",
      utterance: "erase the information i gave you from your memory",
      confirm: true,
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

  it("forgets only the named topic and leaves other facts", async () => {
    const memory = setup();
    await memory.add({ userId: "u1", content: "User: I like tea." });
    await memory.add({ userId: "u1", content: "User: I lives in Paris." });
    const result = await memory.forget({
      userId: "u1",
      utterance: "forget about tea",
    });
    expect(result.contents.join(" ")).toMatch(/tea/i);
    expect(result.contents.join(" ")).not.toMatch(/Paris/i);
    expect(result.removed).toBe(1);
    expect((await memory.search({ userId: "u1", query: "Paris" }))[0]?.memory.content).toMatch(/Paris/);
    await memory.close();
  });

  it("keeps name facts when asked to forget everything except the name", async () => {
    const memory = setup();
    await memory.add({ userId: "u1", content: "User: I like tea." });
    await memory.add({ userId: "u1", content: "User: I lives in Paris." });
    await memory.add({
      userId: "u1",
      content: "User: my name is Aymen Ahmedin",
    });
    const result = await memory.forget({
      userId: "u1",
      utterance: "ok forget every information about me except my name",
    });
    expect(result.removed).toBeGreaterThan(0);
    expect(result.contents.join(" ")).not.toMatch(/name is Aymen/i);
    const kept = await memory.search({ userId: "u1", query: "Aymen", kind: "any", limit: 8 });
    expect(kept.some((hit) => /name/i.test(hit.memory.content))).toBe(true);
    expect(await memory.search({ userId: "u1", query: "tea" }).then((hits) => hits.map((h) => h.memory.content).join(" "))).not.toMatch(
      /tea/i,
    );
    await memory.close();
  });

  it("deletes last retrieved ids when forget them is passed those ids", async () => {
    const memory = setup();
    const [tea] = await memory.add({ userId: "u1", content: "User: I like tea." });
    await memory.add({ userId: "u1", content: "User: I lives in Paris." });
    const result = await memory.forget({
      userId: "u1",
      utterance: "forget them",
      ids: tea ? [tea.id] : [],
    });
    expect(result.removed).toBe(1);
    expect((await memory.search({ userId: "u1", query: "Paris" }))[0]?.memory.content).toMatch(/Paris/);
    await memory.close();
  });

  it("does not wipe the vault for remove this information without a topic", async () => {
    const memory = setup();
    await memory.add({ userId: "u1", content: "User: I like tea." });
    const result = await memory.forget({
      userId: "u1",
      utterance: "remove this information from your memory",
    });
    expect(result.needsConfirm).toBe(true);
    expect(result.removed).toBe(0);
    expect(await memory.search({ userId: "u1", query: "tea" }).then((hits) => hits.length)).toBeGreaterThan(
      0,
    );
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
    expect(await memory.search({ userId: "u1", query: "rewritten a working file" })).toHaveLength(0);
    expect(
      (await memory.search({ userId: "u1", query: "rewritten a working file", kind: "lesson" }))[0]
        ?.memory.id,
    ).toBe(lesson.id);

    await memory.add({ userId: "u1", content: "User: I like tea." });
    await memory.forget({
      userId: "u1",
      utterance: "erase the information i gave you from your memory",
      confirm: true,
    });
    expect(await memory.get(lesson.id)).not.toBeNull();
    expect(await memory.search({ userId: "u1", query: "tea" })).toHaveLength(0);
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
    const expired = hits.find((hit) => hit.expired);
    expect(uncertaintyLine(expired!.memory)).toMatch(/not sure/i);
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

  it("refuses to claim it can change model training", async () => {
    const memory = setup();
    await memory.add({ userId: "u1", content: "User: I like tea." });
    const result = await memory.forget({
      userId: "u1",
      utterance: "unlearn your training data about tea",
    });
    expect(result.refused).toMatch(/harness/i);
    expect(result.removed).toBe(0);
    expect(await memory.search({ userId: "u1", query: "tea" }).then((hits) => hits.length)).toBeGreaterThan(
      0,
    );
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
