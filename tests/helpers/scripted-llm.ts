import { MockLLM } from "../../src/adapters/llm/mock.js";

/** Offline LLM that extracts simple facts and updates a city when it changes. */
export function createScriptedLLM(): MockLLM {
  return new MockLLM(({ system, prompt }) => {
    const sys = system ?? "";

    if (sys.includes("extract durable facts")) {
      return JSON.stringify(extractFromPrompt(prompt));
    }

    if (sys.includes("maintain a user's long-term memory")) {
      return JSON.stringify(reconcileFromPrompt(prompt));
    }

    throw new Error(`Unexpected prompt: ${prompt}`);
  });
}

function extractFromPrompt(prompt: string): Array<{ content: string; importance: number }> {
  const text = prompt.toLowerCase();
  const facts: Array<{ content: string; importance: number }> = [];

  const city = text.match(/moved to ([a-z]+)/) ?? text.match(/lives in ([a-z]+)/);
  if (city?.[1]) {
    facts.push({ content: `User lives in ${capitalize(city[1])}`, importance: 0.9 });
  }

  if (text.includes("likes tea") || text.includes("like tea") || text.includes("love tea")) {
    facts.push({ content: "User likes tea", importance: 0.6 });
  }

  if (text.includes("allergic to peanuts")) {
    facts.push({ content: "User is allergic to peanuts", importance: 1 });
  }

  if (text.includes("works as a nurse") || text.includes("i am a nurse")) {
    facts.push({ content: "User works as a nurse", importance: 0.8 });
  }

  if (facts.length === 0 && text.includes("hello")) {
    return [];
  }

  if (facts.length === 0) {
    const raw = prompt.split("Extract facts from this text:")[1]?.trim();
    if (raw) {
      facts.push({ content: raw, importance: 0.5 });
    }
  }

  return facts;
}

function reconcileFromPrompt(prompt: string): { action: "insert" } | {
  action: "update";
  id: string;
  content: string;
  importance: number;
} {
  const newFact = prompt.match(/New fact: (.+)/)?.[1] ?? "";
  const lives = newFact.match(/User lives in ([A-Za-z]+)/);

  if (lives) {
    const existing = [...prompt.matchAll(/- id=([^\s]+) importance=[0-9.]+ :: User lives in ([A-Za-z]+)/g)];
    const previous = existing[0];
    if (previous?.[1] && previous[2] && previous[2] !== lives[1]) {
      return {
        action: "update",
        id: previous[1],
        content: newFact,
        importance: 0.9,
      };
    }
  }

  return { action: "insert" };
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
