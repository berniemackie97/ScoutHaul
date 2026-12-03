import { describe, expect, it } from "vitest";
import { cellLabel, gapTargets, isOpenGap, outcomeMessage, type CoverageCell, type CoverageItem } from "./coverage-model";

const cell = (state: CoverageCell["state"], extra: Partial<CoverageCell> = {}): CoverageCell => ({ channelAccountId: "a", state, ...extra });

describe("coverage", () => {
  it("counts a missing or ended listing as a gap until a change is on its way", () => {
    expect(isOpenGap(cell("Missing"))).toBe(true);
    expect(isOpenGap(cell("Ended"))).toBe(true);
    expect(isOpenGap(cell("Missing", { taskId: "t" }))).toBe(false);
    for (const state of ["Live", "LiveOnSibling", "PendingDelist", "Excluded", "Sold"] as const) expect(isOpenGap(cell(state))).toBe(false);
  });

  it("says what is happening before how it stands", () => {
    expect(cellLabel(cell("Missing", { taskId: "t", taskAction: "Post", taskStatus: "Open" })).text).toBe("Posting now");
    expect(cellLabel(cell("Missing", { taskId: "t", taskAction: "Post", taskStatus: "Approved" })).text).toBe("Approved");
    expect(cellLabel(cell("Excluded")).text).toBe("Not here");
  });

  it("acts only on the chosen items that still have the gap", () => {
    const items: CoverageItem[] = [
      { id: "1", cells: [cell("Missing")] },
      { id: "2", cells: [cell("Live")] },
      { id: "3", cells: [cell("Missing")] },
    ];
    expect(gapTargets(items, new Set(["1", "2"]), "a")).toEqual([{ inventoryItemId: "1", channelAccountId: "a" }]);
  });

  it("never reports a refusal as done", () => {
    const refused = [{ reason: "It needs a photo." }, { reason: "It needs a photo." }];
    expect(outcomeMessage(0, "approved", refused)).toBe("2 not: It needs a photo.");
    expect(outcomeMessage(3, "approved", refused)).toBe("3 approved. 2 not: It needs a photo.");
    expect(outcomeMessage(1, "approved", [])).toBe("1 approved.");
  });
});
