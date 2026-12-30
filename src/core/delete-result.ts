import type { DeleteResult, DeleteStoreClear, MemoryRecord } from "./types.js";

/** Build a structured delete receipt. Vectors live in the same row as the fact. */
export function deletionReceipt(records: MemoryRecord[], query?: string): DeleteResult {
  const ids = records.map((record) => record.id);
  const contents = records.map((record) => record.content);
  const n = records.length;
  const stores: DeleteStoreClear[] = [
    {
      name: "primary",
      cleared: true,
      entries: n,
      note: "SQLite or in-memory fact rows",
    },
    {
      name: "embeddings",
      cleared: true,
      entries: n,
      note: "Inline vectors on the same row; no separate index",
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
    ok: true,
    removed: n,
    ids,
    contents,
    stores,
    query,
  };
}
