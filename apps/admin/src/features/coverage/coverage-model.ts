import type { components } from "@overhaul/api-client";

export type Coverage = components["schemas"]["ChannelCoverageDto"];
export type CoverageItem = components["schemas"]["CoverageItemDto"];
export type CoverageCell = components["schemas"]["CoverageCellDto"];
export type CoverageAccount = components["schemas"]["CoverageAccountDto"];
export type CoverageTarget = components["schemas"]["CoverageTarget"];
export type CoverageRefusal = components["schemas"]["CoverageRefusalDto"];
export type ListingTask = components["schemas"]["ListingTaskDto"];
export type ListingAction = components["schemas"]["ListingTaskAction"];

/** Nothing there and nothing on its way there. */
export function isOpenGap(cell: CoverageCell): boolean {
  return (cell.state === "Missing" || cell.state === "Ended") && !cell.taskId;
}

type CellTone = "success" | "warning" | "info" | "outline" | "secondary";

/** One cell in a word or two. */
export function cellLabel(cell: CoverageCell): { text: string; tone: CellTone } {
  if (cell.taskId) {
    const verb = cell.taskAction === "Delist" ? "Coming down" : cell.taskAction === "Update" ? "Updating" : "Posting";
    return { text: cell.taskStatus === "Open" ? `${verb} now` : "Approved", tone: "info" };
  }

  switch (cell.state) {
    case "Live":
      return { text: "Live", tone: "success" };
    case "LiveOnSibling":
      return { text: "Live on another account", tone: "success" };
    case "PendingDelist":
      return { text: "Take down", tone: "warning" };
    case "Excluded":
      return { text: "Not here", tone: "outline" };
    case "Sold":
      return { text: "Sold", tone: "secondary" };
    case "Ended":
      return { text: "Ended", tone: "warning" };
    default:
      return { text: "Not listed", tone: "warning" };
  }
}

export function cellOn(item: CoverageItem, accountId: string | undefined): CoverageCell | undefined {
  return item.cells?.find((cell) => cell.channelAccountId === accountId);
}

/** The chosen items that still have a gap on the account. */
export function gapTargets(items: readonly CoverageItem[], chosen: ReadonlySet<string>, accountId: string): CoverageTarget[] {
  return items
    .filter((item) => chosen.has(item.id ?? "") && cellOn(item, accountId) !== undefined && isOpenGap(cellOn(item, accountId)!))
    .map((item) => ({ inventoryItemId: item.id, channelAccountId: accountId }));
}

export function actionName(action: ListingAction | undefined, channel: string | null | undefined): string {
  return `${action === "Delist" ? "Take down from" : action === "Update" ? "Update on" : "Post to"} ${channel}`;
}

/** "3 approved · 2 not: It needs a photo." — refusals said once each. */
export function outcomeMessage(done: number, what: string, refused: readonly CoverageRefusal[]): string {
  const reasons = [...new Set(refused.map((refusal) => refusal.reason).filter(Boolean))];
  const said = `${done} ${what}.`;
  if (refused.length === 0) return said;
  const shown = reasons.slice(0, 3).join(" ");
  return `${done > 0 ? `${said} ` : ""}${refused.length} not: ${shown}${reasons.length > 3 ? " …" : ""}`;
}
