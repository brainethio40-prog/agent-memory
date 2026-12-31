import type { AnswerSource, MemoryRecord } from "./types.js";
import { factKind } from "./time.js";

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** Short date for humans, e.g. "12 May" or "12 May 2025". */
export function formatSavedOn(iso: string, now = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "an earlier day";
  }
  const day = date.getUTCDate();
  const month = MONTHS[date.getUTCMonth()] ?? "May";
  if (date.getUTCFullYear() === now.getUTCFullYear()) {
    return `${day} ${month}`;
  }
  return `${day} ${month} ${date.getUTCFullYear()}`;
}

function shortFact(content: string): string {
  return content
    .replace(/^user\s+/i, "")
    .replace(/^lives in /i, "lives in ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

/** Visible citation. No ids, scores, or store names. */
export function formatSourceLine(source: Pick<AnswerSource, "content" | "savedAt">): string {
  return `Remembered from ${formatSavedOn(source.savedAt)}: ${shortFact(source.content)}`;
}

export function toAnswerSource(record: MemoryRecord): AnswerSource {
  const savedAt = record.createdAt.toISOString();
  const content = record.content;
  return {
    id: record.id,
    content,
    savedAt,
    kind: factKind(record),
    line: formatSourceLine({ content, savedAt }),
  };
}
