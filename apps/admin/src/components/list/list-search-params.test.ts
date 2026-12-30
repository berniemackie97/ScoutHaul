import { describe, expect, it } from "vitest";
import { nextSearchParams } from "./list-search-params";

describe("nextSearchParams", () => {
  it("sets q and resets page", () => {
    const params = nextSearchParams("stage=ToPack&page=4", "  lamp  ");
    expect(params.get("q")).toBe("lamp");
    expect(params.get("stage")).toBe("ToPack");
    expect(params.get("page")).toBeNull();
  });

  it("clears q when the box is empty", () => {
    const params = nextSearchParams("q=lamp&page=2", "   ");
    expect(params.get("q")).toBeNull();
    expect(params.get("page")).toBeNull();
  });
});
