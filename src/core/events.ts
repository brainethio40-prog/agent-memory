import type { DeleteResult, FactKind, MemoryEvent, MemoryEventListener } from "./types.js";

export function nowIso(date = new Date()): string {
  return date.toISOString();
}

/**
 * Tiny typed bus. No UI. Apps subscribe with onEvent or Memory.on().
 * Payloads are labels and counts — never fact text.
 */
export class MemoryEventBus {
  private readonly listeners = new Set<MemoryEventListener>();

  constructor(private readonly hook?: MemoryEventListener) {}

  on(listener: MemoryEventListener): () => void {
    this.listeners.add(listener);
    return () => this.off(listener);
  }

  off(listener: MemoryEventListener): void {
    this.listeners.delete(listener);
  }

  emit(event: MemoryEvent): void {
    this.hook?.(event);
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}

export function emitDeletion(bus: MemoryEventBus, result: DeleteResult, locate: MemoryEvent): void {
  bus.emit(locate);
  for (const store of result.stores) {
    bus.emit({
      type: "delete.store",
      at: nowIso(),
      store: store.name,
      entries: store.entries,
      cleared: store.cleared,
    });
  }
  bus.emit({
    type: "delete.confirm",
    at: nowIso(),
    removed: result.removed,
    leftover: result.leftover,
  });
}

export function factKinds(kinds: Array<FactKind | string>): string[] {
  return [...new Set(kinds)];
}

/** Short labels for activity UIs. Never includes fact text. */
export function activityLine(event: MemoryEvent): string {
  switch (event.type) {
    case "fact.extracted":
      return `extract: ${event.kind} ×${event.count}`;
    case "memory.saved":
      return `save: ${event.kind} @ ${event.at}`;
    case "memory.updated":
      return `update: ${event.kind} @ ${event.at}`;
    case "memory.searched":
      return `search: retrieved ${event.retrieved}`;
    case "knowledge.registered":
      return `register: ${event.kind}`;
    case "lesson.recorded":
      return "lesson: recorded";
    case "delete.locate":
      return `delete: locate ${event.scope} matched ${event.matched}`;
    case "delete.store":
      return `store.${event.store}: ${event.cleared ? "removed" : "failed"} ${event.entries}`;
    case "delete.confirm":
      return event.leftover
        ? `confirm: leftover after removing ${event.removed}`
        : `confirm: removed ${event.removed}`;
    default: {
      const never: never = event;
      return String(never);
    }
  }
}
