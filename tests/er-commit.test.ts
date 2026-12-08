import { describe, expect, it } from "vitest";
import { batchErCommitSlots, ER_COMMIT_MAX_REMAINING, ER_SLOT_IDS, dropClosedSlots, erRetryReason, hideRecentlyClosed, isAlreadyClosed, rememberSig } from "@/lib/er";

describe("ER commit batching", () => {
  it("caps remaining accounts at 2 so each commit_er stays at <= 4 PDAs", () => {
    expect(ER_COMMIT_MAX_REMAINING).toBe(2);
    expect(ER_SLOT_IDS).toHaveLength(6);
  });

  it("returns one empty batch when there are no delegated position slots", () => {
    expect(batchErCommitSlots([])).toEqual([[]]);
  });

  it("batches 6 delegated slots into 3 groups of 2", () => {
    const batches = batchErCommitSlots([...ER_SLOT_IDS]);
    expect(batches).toEqual([
      [1_000_000, 1_000_001],
      [1_000_002, 1_000_003],
      [1_000_004, 1_000_005],
    ]);
    for (const batch of batches) {
      expect(batch.length).toBeLessThanOrEqual(ER_COMMIT_MAX_REMAINING);
    }
  });

  it("handles partial final batches", () => {
    expect(batchErCommitSlots(["a"])).toEqual([["a"]]);
    expect(batchErCommitSlots(["a", "b"])).toEqual([["a", "b"]]);
    expect(batchErCommitSlots(["a", "b", "c"])).toEqual([["a", "b"], ["c"]]);
    expect(batchErCommitSlots(["a", "b", "c", "d", "e"])).toEqual([["a", "b"], ["c", "d"], ["e"]]);
  });
});

describe("ER send retry", () => {
  const failed = (code: number) => new Error(`ER transaction failed: {"InstructionError":[0,{"Custom":${code}}]}`);
  it("waits for a fresh price and resends only when the program saw a stale price on a priced trade", () => {
    expect(erRetryReason(failed(6001), true)).toBe("price");
    expect(erRetryReason(failed(6001), false)).toBeNull();
    expect(erRetryReason(failed(2001), true)).toBeNull();
    expect(erRetryReason(failed(6000), true)).toBeNull();
  });
  it("refreshes an expired blockhash, and never resends after a timeout (the first one may still land)", () => {
    expect(erRetryReason(new Error("Transaction simulation failed: Blockhash not found"), false)).toBe("blockhash");
    expect(erRetryReason(new Error("ER confirmation timed out"), true)).toBeNull();
    expect(erRetryReason("Cancelled in wallet", true)).toBeNull();
  });
});

describe("stale rollup position list", () => {
  it("drops a position whose slot a later read found empty, and keeps the rest", () => {
    const m = new Map([["A", 1], ["B", 2]]);
    expect(dropClosedSlots(m, ["A", "C"])).toEqual(["A"]);
    expect([...m.keys()]).toEqual(["B"]);
  });
  it("recognises a close of a position that is already gone", () => {
    expect(isAlreadyClosed(new Error("ER transaction failed: {\"InstructionError\":[0,{\"Custom\":2001}]}"))).toBe(true);
    expect(isAlreadyClosed(new Error("ER transaction failed: {\"InstructionError\":[0,{\"Custom\":20011}]}"))).toBe(false);
    expect(isAlreadyClosed(new Error("ER transaction failed: {\"InstructionError\":[0,{\"Custom\":6001}]}"))).toBe(false);
  });
});

describe("positions closed in this tab", () => {
  it("stay hidden while a read still returns them, but a reopened slot shows", () => {
    const closed = new Map([["A", { openedAt: 100, until: 2_000 }], ["B", { openedAt: 100, until: 2_000 }], ["C", { openedAt: 1, until: 500 }]]);
    const m = new Map([["A", { openedAt: 100 }], ["B", { openedAt: 150 }], ["C", { openedAt: 1 }]]);
    expect(hideRecentlyClosed(m, closed, 1_000)).toEqual(["A"]);
    expect([...m.keys()]).toEqual(["B", "C"]); // B was reopened; C expired
    expect(closed.has("C")).toBe(false);
  });
  it("remembers the newest signatures only", () => {
    const sent = new Set<string>();
    for (const s of ["a", "b", "c"]) rememberSig(sent, s, 2);
    expect([...sent]).toEqual(["b", "c"]);
  });
});
