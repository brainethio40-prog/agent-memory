import type { DeleteResult, DeleteStoreClear, MemoryRecord } from "./types.js";

export interface DeletionReceiptOptions {
  query?: string;
  /** Caller asked to delete a specific id that was not in the primary store. */
  missingTarget?: boolean;
  /** Semantic hits whose primary row could not be removed. */
  failedRemoves?: number;
}

/** Build a structured delete receipt. Vectors live in the same row as the fact. */
export function deletionReceipt(
  records: MemoryRecord[],
  queryOrOptions?: string | DeletionReceiptOptions,
): DeleteResult {
  const options =
    typeof queryOrOptions === "string" ? { query: queryOrOptions } : (queryOrOptions ?? {});
  const ids = records.map((record) => record.id);
  const contents = records.map((record) => record.content);
  const n = records.length;
  const failedRemoves = options.failedRemoves ?? 0;
  const missingTarget = options.missingTarget === true;
  const leftover = missingTarget || failedRemoves > 0;
  const primaryNote = missingTarget
    ? "Target id was not in the primary store"
    : failedRemoves > 0
      ? `Removed ${n}; ${failedRemoves} row(s) could not be deleted`
      : "SQLite or in-memory fact rows";

  const stores: DeleteStoreClear[] = [
    {
      name: "primary",
      cleared: !leftover,
      entries: n,
      note: primaryNote,
    },
    {
      name: "embeddings",
      cleared: !leftover,
      entries: n,
      note: missingTarget
        ? "No embedding row for the missing id"
        : "Inline vectors on the same row; no separate index",
    },
    {
      name: "cache",
      cleared: true,
      entries: 0,
      note: "Library has no memory cache",
    },
    {
      name: "logs",
      cleared: true,
      entries: 0,
      note: "Library does not keep deleted facts in logs",
    },
  ];

  return {
    ok: !leftover,
    removed: n,
    ids,
    contents,
    stores,
    query: options.query,
    deletedAt: new Date().toISOString(),
    leftover,
  };
}
