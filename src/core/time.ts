import type { FactKind, MemoryRecord } from "./types.js";

export function factKind(record: MemoryRecord): FactKind | string {
  const kind = record.metadata.kind;
  return typeof kind === "string" ? kind : "durable";
}

export function factExpiry(record: MemoryRecord): Date | null {
  const raw = record.metadata.expiresAt;
  if (typeof raw !== "string" || raw.trim() === "") {
    return null;
  }
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function isExpired(record: MemoryRecord, now = new Date()): boolean {
  const expiry = factExpiry(record);
  return expiry !== null && expiry.getTime() <= now.getTime();
}

export function durationHint(record: MemoryRecord): string | null {
  const hint = record.metadata.durationHint;
  return typeof hint === "string" && hint.trim() !== "" ? hint : null;
}

export function isLesson(record: MemoryRecord): boolean {
  return factKind(record) === "lesson";
}

export function askedExpiry(record: MemoryRecord): boolean {
  return record.metadata.askedExpiry === true;
}

export function shouldAskExpiry(record: MemoryRecord, now = new Date()): boolean {
  return (
    factKind(record) === "temporary" &&
    !isExpired(record, now) &&
    !factExpiry(record) &&
    !askedExpiry(record)
  );
}

/** Honest line after a temporary fact's expected end. */
export function uncertaintyLine(record: MemoryRecord): string {
  const hint = durationHint(record);
  const body = record.content.replace(/^user\s+/i, "").replace(/\.$/, "");
  if (hint) {
    return `${body}. You said this would last ${hint}. I am not sure whether that is still true.`;
  }
  return `${body}. I am not sure whether that is still true.`;
}
