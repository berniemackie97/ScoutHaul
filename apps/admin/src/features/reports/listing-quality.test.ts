import { describe, expect, it } from "vitest";
import { latestByListing, type QualitySnapshot } from "./listing-quality";

const row = (id: string, listing: string, generated: string): QualitySnapshot => ({
  id,
  platform: "eBay",
  externalListingId: listing,
  title: listing,
  reportGeneratedAt: generated,
  importedAt: generated,
});

describe("latestByListing", () => {
  it("keeps the newest snapshot per listing", () => {
    const latest = latestByListing([
      row("a", "1", "2026-01-01T00:00:00Z"),
      row("b", "1", "2026-02-01T00:00:00Z"),
      row("c", "2", "2026-01-15T00:00:00Z"),
    ]);
    expect(latest.map((entry) => entry.id).sort()).toEqual(["b", "c"]);
  });
});
