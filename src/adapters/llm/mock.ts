import type { LLMAdapter } from "../../core/types.js";

export type MockLLMHandler = (input: {
  system?: string;
  prompt: string;
}) => string | Promise<string>;

/**
 * Programmable LLM for offline tests.
 * Pass a handler, or a map of prompt substrings to replies.
 */
export class MockLLM implements LLMAdapter {
  public readonly calls: Array<{ system?: string; prompt: string }> = [];

  constructor(private readonly handler: MockLLMHandler | Record<string, string>) {}

  async complete(input: { system?: string; prompt: string }): Promise<string> {
    this.calls.push(input);

    if (typeof this.handler === "function") {
      return this.handler(input);
    }

    for (const [needle, reply] of Object.entries(this.handler)) {
      if (input.prompt.includes(needle) || input.system?.includes(needle)) {
        return reply;
      }
    }

    throw new Error(`MockLLM has no reply for prompt: ${input.prompt}`);
  }
}
