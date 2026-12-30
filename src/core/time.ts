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
