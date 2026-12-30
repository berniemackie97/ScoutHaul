export type QualitySnapshot = {
  id: string;
  platform: string;
  externalListingId: string;
  title: string;
  categoryName?: string | null;
  listingCondition?: string | null;
  priceRange?: string | null;
  reportGeneratedAt: string;
  importedAt: string;
  platformListingId?: string | null;
  action?: string | null;
  dailyImpressions?: number | null;
  clickThroughRate?: number | null;
  salesConversionRate?: number | null;
  promotedListingsAdRate?: number | null;
  recommendedItemSpecificsFilled?: number | null;
  recommendedItemSpecificsToAdd?: string | null;
  brand?: string | null;
  photoCount?: number | null;
  titleKeywordCount?: number | null;
  freeShipping?: boolean | null;
  estimatedHandlingDays?: number | null;
  acceptsReturns?: boolean | null;
  promotedListings?: boolean | null;
  bestOffer?: boolean | null;
};

export type CategoryRollup = {
  category: string;
  count: number;
  impressions: number;
  averageCtr: number | null;
  averageConversion: number | null;
  photoGaps: number;
  specificsGaps: number;
  unpromoted: number;
};

export function latestByListing(snapshots: QualitySnapshot[]): QualitySnapshot[] {
  const sorted = snapshots
    .slice()
    .sort(
      (left, right) =>
        new Date(right.reportGeneratedAt).getTime() - new Date(left.reportGeneratedAt).getTime() ||
        new Date(right.importedAt).getTime() - new Date(left.importedAt).getTime(),
    );
  const byListing = new Map<string, QualitySnapshot>();
  for (const snapshot of sorted) {
    if (!byListing.has(snapshot.externalListingId)) byListing.set(snapshot.externalListingId, snapshot);
  }
  return [...byListing.values()];
}

export function categoryRollups(rows: QualitySnapshot[]): CategoryRollup[] {
  const groups = new Map<string, QualitySnapshot[]>();
  for (const row of rows) {
    const key = row.categoryName || "Uncategorized";
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }

  return [...groups.entries()]
    .map(([category, items]) => ({
      category,
      count: items.length,
      impressions: items.reduce((sum, row) => sum + (row.dailyImpressions ?? 0), 0),
      averageCtr: average(items.map((row) => row.clickThroughRate)),
      averageConversion: average(items.map((row) => row.salesConversionRate)),
      photoGaps: items.filter((row) => (row.photoCount ?? 0) > 0 && (row.photoCount ?? 0) < 8).length,
      specificsGaps: items.filter((row) => Boolean(row.recommendedItemSpecificsToAdd)).length,
      unpromoted: items.filter((row) => row.promotedListings === false).length,
    }))
    .sort((left, right) => right.impressions - left.impressions);
}

export function actionBoard(rows: QualitySnapshot[]): QualitySnapshot[] {
  return rows
    .slice()
    .sort((left, right) => score(right) - score(left))
    .slice(0, 100);
}

function score(row: QualitySnapshot): number {
  const impressions = row.dailyImpressions ?? 0;
  const lowCtrPenalty = row.clickThroughRate == null || row.clickThroughRate < 0.005 ? 1 : 0.4;
  const photoGap = (row.photoCount ?? 0) > 0 && (row.photoCount ?? 0) < 8 ? 30 : 0;
  const specificsGap = row.recommendedItemSpecificsToAdd ? 40 : 0;
  const promotionGap = row.promotedListings === false ? 20 : 0;
  return impressions * lowCtrPenalty + photoGap + specificsGap + promotionGap;
}

export function average(values: Array<number | null | undefined>): number | null {
  const usable = values.filter((value): value is number => typeof value === "number");
  if (usable.length === 0) return null;
  return usable.reduce((sum, value) => sum + value, 0) / usable.length;
}

export function asQualitySnapshot(row: {
  id?: string;
  platform?: string | null;
  externalListingId?: string | null;
  title?: string | null;
  categoryName?: string | null;
  listingCondition?: string | null;
  priceRange?: string | null;
  reportGeneratedAt?: string;
  importedAt?: string;
  platformListingId?: string | null;
  action?: string | null;
  dailyImpressions?: number | null;
  clickThroughRate?: number | null;
  salesConversionRate?: number | null;
  promotedListingsAdRate?: number | null;
  recommendedItemSpecificsFilled?: number | null;
  recommendedItemSpecificsToAdd?: string | null;
  brand?: string | null;
  photoCount?: number | null;
  titleKeywordCount?: number | null;
  freeShipping?: boolean | null;
  estimatedHandlingDays?: number | null;
  acceptsReturns?: boolean | null;
  promotedListings?: boolean | null;
  bestOffer?: boolean | null;
}): QualitySnapshot | null {
  if (!row.id || !row.externalListingId || !row.reportGeneratedAt || !row.importedAt) return null;
  return {
    id: row.id,
    platform: row.platform ?? "eBay",
    externalListingId: row.externalListingId,
    title: row.title ?? "Untitled listing",
    categoryName: row.categoryName,
    listingCondition: row.listingCondition,
    priceRange: row.priceRange,
    reportGeneratedAt: row.reportGeneratedAt,
    importedAt: row.importedAt,
    platformListingId: row.platformListingId,
    action: row.action,
    dailyImpressions: row.dailyImpressions,
    clickThroughRate: row.clickThroughRate,
    salesConversionRate: row.salesConversionRate,
    promotedListingsAdRate: row.promotedListingsAdRate,
    recommendedItemSpecificsFilled: row.recommendedItemSpecificsFilled,
    recommendedItemSpecificsToAdd: row.recommendedItemSpecificsToAdd,
    brand: row.brand,
    photoCount: row.photoCount,
    titleKeywordCount: row.titleKeywordCount,
    freeShipping: row.freeShipping,
    estimatedHandlingDays: row.estimatedHandlingDays,
    acceptsReturns: row.acceptsReturns,
    promotedListings: row.promotedListings,
    bestOffer: row.bestOffer,
  };
}
