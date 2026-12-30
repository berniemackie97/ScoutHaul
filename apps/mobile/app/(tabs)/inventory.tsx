import { Ionicons } from '@expo/vector-icons';
import { FlashList } from '@shopify/flash-list';
import { router, useFocusEffect } from 'expo-router';
import { memo, useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '../../src/api';
import type { InventoryBrowseParams } from '../../src/api/inventory';
import { Button } from '../../src/components/Button';
import { EmptyState } from '../../src/components/EmptyState';
import { ErrorBanner } from '../../src/components/ErrorBanner';
import { FilterChips } from '../../src/components/FilterChips';
import { PhotoThumbnail } from '../../src/components/PhotoThumbnail';
import { SearchBar } from '../../src/components/SearchBar';
import { SkeletonList } from '../../src/components/Skeleton';
import { StatusPill } from '../../src/components/StatusPill';
import { Text } from '../../src/components/Text';
import { radius, spacing } from '../../src/components/theme';
import { useAppTheme } from '../../src/context/ThemeContext';
import type { InventoryItem, InventoryStatus } from '../../src/domain/types';
import {
  archiveInventoryPolicy,
  inventoryCostBasis,
  inventorySummaryBadges,
  isOrderManagedInventory,
} from '../../src/domain/inventoryOperations';
import { invalidateResourceCache } from '../../src/hooks/useApiResource';
import { formatMoney } from '../../src/utils/money';
import { getHeroPhoto } from '../../src/utils/photos';
import { resolvePhotoUrl } from '../../src/utils/photoUrl';
import { inventoryStatusTone } from '../../src/utils/statusTone';

type StatusFilter = 'All' | 'Active' | 'NeedsWork' | 'Listed' | 'Sold';

const PAGE_SIZE = 25;
const SEARCH_DEBOUNCE_MS = 250;
const STALE_TIME_MS = 30_000;
const MAX_HERO_CACHE = 200;

const filterOptions: { value: StatusFilter; label: string }[] = [
  { value: 'All', label: 'All' },
  { value: 'Active', label: 'Active' },
  { value: 'NeedsWork', label: 'Needs Work' },
  { value: 'Listed', label: 'Listed' },
  { value: 'Sold', label: 'Sold' },
];

function filterToBrowseParams(filter: StatusFilter, search: string, page: number): InventoryBrowseParams {
  const base: InventoryBrowseParams = {
    page,
    pageSize: PAGE_SIZE,
    desc: true,
    search: search.trim() || undefined,
  };
  switch (filter) {
    case 'Active':
      return { ...base, lifecycle: 'Active' };
    case 'NeedsWork':
      return { ...base, needsBenchWork: true };
    case 'Listed':
      return { ...base, status: 'Listed' };
    case 'Sold':
      return { ...base, lifecycle: 'Sold' };
    case 'All':
    default:
      return base;
  }
}

function formatStatus(status: InventoryStatus): string {
  const map: Partial<Record<InventoryStatus, string>> = {
    NeedsCleaning: 'Needs Cleaning',
    NeedsTesting: 'Needs Testing',
    NeedsPhotos: 'Needs Photos',
    ReadyToList: 'Ready to List',
  };
  return map[status] ?? status;
}

// Bounded cache for local hero photo URIs — prevents DB thrash while avoiding unbounded growth.
const heroUriCache = new Map<string, string | null>();

function setHeroUriCache(id: string, uri: string | null) {
  if (heroUriCache.has(id)) {
    heroUriCache.delete(id);
  } else if (heroUriCache.size >= MAX_HERO_CACHE) {
    const oldest = heroUriCache.keys().next().value;
    if (oldest !== undefined) heroUriCache.delete(oldest);
  }
  heroUriCache.set(id, uri);
}

function useHeroUri(item: InventoryItem) {
  const typedHero = item.photos?.find((photo) => photo.isHero) ?? item.photos?.[0];
  const remoteHero = resolvePhotoUrl(
    item.heroPhotoThumbnailUrl ?? typedHero?.thumbnailUrl ?? item.photoUrls?.[0],
  );
  const [, onCacheFilled] = useReducer((count: number) => count + 1, 0);

  useEffect(() => {
    if (remoteHero) return;
    if (heroUriCache.has(item.id)) return;

    let isActive = true;
    void getHeroPhoto(item.id).then((uri) => {
      setHeroUriCache(item.id, uri);
      if (isActive) onCacheFilled();
    });

    return () => {
      isActive = false;
    };
  }, [item.id, remoteHero]);

  return remoteHero ?? heroUriCache.get(item.id) ?? null;
}

const ItemCard = memo(function ItemCard({
  item,
  onPress,
  onAnalyze,
  onCreateListing,
  onArchive,
}: {
  item: InventoryItem;
  onPress: (item: InventoryItem) => void;
  onAnalyze: (item: InventoryItem) => void;
  onCreateListing: (item: InventoryItem) => void;
  onArchive: (item: InventoryItem) => void;
}) {
  const { colors: c, shadows: s } = useAppTheme();
  const heroUri = useHeroUri(item);
  const badges = inventorySummaryBadges(item);
  const costBasis = inventoryCostBasis(item);
  const lockedForArchive = archiveInventoryPolicy(item).allowed === false;
  const orderManaged = isOrderManagedInventory(item);

  const handlePress = useCallback(() => onPress(item), [item, onPress]);
  const handleAnalyze = useCallback(() => onAnalyze(item), [item, onAnalyze]);
  const handleList = useCallback(() => onCreateListing(item), [item, onCreateListing]);
  const handleArchive = useCallback(() => onArchive(item), [item, onArchive]);

  return (
    <View style={[styles.itemCard, { backgroundColor: c.surface, borderColor: c.borderLight, ...s.sm }]}>
      <Pressable
        onPress={handlePress}
        accessibilityRole="button"
        accessibilityLabel={`${item.title}, ${formatStatus(item.status)}`}
        style={({ pressed }) => [pressed && { opacity: 0.85 }]}
      >
        <View style={styles.itemRow}>
          <PhotoThumbnail uri={heroUri} size={48} />
          <View style={styles.itemContent}>
            <View style={styles.itemHeader}>
              <Text variant="bodyBold" numberOfLines={1} style={styles.itemTitle}>
                {item.title}
              </Text>
              <StatusPill
                label={formatStatus(item.status)}
                tone={inventoryStatusTone(item.status)}
                size="sm"
              />
            </View>
            <View style={styles.itemMeta}>
              <Text variant="caption" numberOfLines={1}>
                {[item.condition ?? 'Condition unknown', item.category, item.brand].filter(Boolean).join(' · ')}
              </Text>
              <Text variant="caption">
                Cost {formatMoney(costBasis)}
                {item.estimatedSalePrice ? ` · Value ${formatMoney(item.estimatedSalePrice)}` : ''}
              </Text>
              {badges.length > 0 ? (
                <View style={styles.itemBadgeRow}>
                  {badges.slice(0, 3).map((badge) => (
                    <StatusPill key={badge} label={badge} tone="neutral" size="sm" />
                  ))}
                </View>
              ) : null}
            </View>
          </View>
        </View>
      </Pressable>
      <View style={[styles.itemActions, { borderTopColor: c.borderLight }]}>
        <InlineAction icon="calculator-outline" label="Analyze" color={c.primary} onPress={handleAnalyze} />
        <InlineAction
          icon={orderManaged ? 'receipt-outline' : 'pricetag-outline'}
          label={orderManaged ? 'Orders' : 'List'}
          color={orderManaged ? c.primary : c.info}
          onPress={handleList}
        />
        <InlineAction
          icon={lockedForArchive ? 'lock-closed-outline' : 'archive-outline'}
          label={lockedForArchive ? 'Locked' : 'Archive'}
          color={lockedForArchive ? c.textMuted : c.danger}
          onPress={handleArchive}
        />
      </View>
    </View>
  );
});

export default function InventoryListScreen() {
  const { colors: c } = useAppTheme();
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [filter, setFilter] = useState<StatusFilter>('All');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  const inFlightRef = useRef<AbortController | null>(null);
  const latestRequestRef = useRef(0);
  const lastFetchedAtRef = useRef(0);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => () => inFlightRef.current?.abort(), []);

  const fetchPage = useCallback(
    async (targetPage: number, mode: 'initial' | 'refresh' | 'more') => {
      if (mode !== 'more') {
        inFlightRef.current?.abort();
      }
      const controller = new AbortController();
      if (mode !== 'more') inFlightRef.current = controller;
      const requestId = ++latestRequestRef.current;

      if (mode === 'refresh') {
        heroUriCache.clear();
        setRefreshing(true);
      } else if (mode === 'more') {
        setLoadingMore(true);
      } else {
        setIsLoading(true);
      }

      try {
        const result = await api.browseInventory(
          filterToBrowseParams(filter, debouncedSearch, targetPage),
          { signal: controller.signal },
        );
        if (requestId !== latestRequestRef.current) return;
        setItems((current) => (mode === 'more' ? [...current, ...result.items] : result.items));
        setTotal(result.total);
        setPage(result.page);
        setPageCount(result.pageCount);
        setError(null);
        lastFetchedAtRef.current = Date.now();
      } catch (e) {
        if (controller.signal.aborted) return;
        if (requestId !== latestRequestRef.current) return;
        setError(e instanceof Error ? e.message : 'Inventory unavailable.');
      } finally {
        if (requestId === latestRequestRef.current) {
          setIsLoading(false);
          setRefreshing(false);
          setLoadingMore(false);
        }
      }
    },
    [filter, debouncedSearch],
  );

  // Refetch whenever filter or debounced search changes.
  useEffect(() => {
    void fetchPage(1, items.length > 0 ? 'refresh' : 'initial');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchPage]);

  // On tab focus, skip hammering the network if we just fetched within STALE_TIME_MS.
  useFocusEffect(
    useCallback(() => {
      if (lastFetchedAtRef.current > 0 && Date.now() - lastFetchedAtRef.current < STALE_TIME_MS) {
        return;
      }
      if (lastFetchedAtRef.current > 0) {
        void fetchPage(1, 'refresh');
      }
    }, [fetchPage]),
  );

  const handleLoadMore = useCallback(() => {
    if (loadingMore || isLoading || refreshing || page >= pageCount) return;
    void fetchPage(page + 1, 'more');
  }, [loadingMore, isLoading, refreshing, page, pageCount, fetchPage]);

  const archiveItem = useCallback(async (id: string) => {
    try {
      await api.deleteInventory(id);
      setItems((current) => current.filter((item) => item.id !== id));
      setTotal((current) => Math.max(0, current - 1));
      invalidateResourceCache('scout:');
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to archive item.');
    }
  }, []);

  const confirmArchiveItem = useCallback(
    (item: InventoryItem) => {
      const archivePolicy = archiveInventoryPolicy(item);
      if (!archivePolicy.allowed) {
        Alert.alert(
          'Archive locked',
          archivePolicy.reason,
          [
            { text: 'Cancel', style: 'cancel' },
            archivePolicy.recovery === 'orders'
              ? { text: 'Open Orders', onPress: () => router.push('/(tabs)/orders') }
              : { text: 'Edit Item', onPress: () => router.push({ pathname: '/inventory/edit', params: { id: item.id } }) },
          ],
        );
        return;
      }

      Alert.alert(
        'Archive item?',
        item.title,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Archive', style: 'destructive', onPress: () => void archiveItem(item.id) },
        ],
      );
    },
    [archiveItem],
  );

  const createDraftListing = useCallback(async (item: InventoryItem) => {
    if (isOrderManagedInventory(item)) {
      router.push('/(tabs)/orders');
      return;
    }

    const listPrice = item.estimatedSalePrice ?? item.sellerAskingPrice ?? item.purchasePrice;
    if (!listPrice || listPrice <= 0) {
      setError('Set an estimated sale price before creating a listing draft.');
      return;
    }

    try {
      await api.createListing({
        inventoryItemId: item.id,
        platform: 'eBay',
        listingUrl: null,
        listPrice,
        notes: null,
      });
      router.push('/listing-queue');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to create listing draft.');
    }
  }, []);

  const handleOpenItem = useCallback((item: InventoryItem) => {
    router.push(`/inventory/${item.id}`);
  }, []);

  const handleAnalyzeItem = useCallback((item: InventoryItem) => {
    router.push({ pathname: '/deal-analyzer', params: { inventoryItemId: item.id } });
  }, []);

  const renderItem = useCallback(
    ({ item }: { item: InventoryItem }) => (
      <View style={styles.listItem}>
        <ItemCard
          item={item}
          onPress={handleOpenItem}
          onAnalyze={handleAnalyzeItem}
          onCreateListing={createDraftListing}
          onArchive={confirmArchiveItem}
        />
      </View>
    ),
    [handleOpenItem, handleAnalyzeItem, createDraftListing, confirmArchiveItem],
  );

  const hasFilters = filter !== 'All' || debouncedSearch.trim().length > 0;

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: c.background }]} edges={['top', 'left', 'right']}>
      {/* Fixed search & filter header stays mounted so typing never blurs the input. */}
      <View style={styles.fixedHeader}>
        <View style={styles.header}>
          <Text variant="title">Inventory</Text>
          <Button
            label="Add"
            icon="add-outline"
            size="sm"
            onPress={() => router.push('/inventory/edit')}
          />
        </View>

        <SearchBar
          value={search}
          onChangeText={setSearch}
          placeholder="Search name, barcode, brand, bin..."
        />

        <FilterChips options={filterOptions} selected={filter} onSelect={setFilter} />

        {error ? <ErrorBanner message={error} onRetry={() => void fetchPage(1, 'initial')} /> : null}
      </View>

      <FlashList
        data={isLoading ? [] : items}
        renderItem={renderItem}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.listContent}
        keyboardShouldPersistTaps="handled"
        onEndReached={handleLoadMore}
        onEndReachedThreshold={0.4}
        ListHeaderComponent={
          !isLoading && items.length > 0 ? (
            <Text variant="caption" style={styles.countLabel}>
              {total} item{total !== 1 ? 's' : ''}
            </Text>
          ) : null
        }
        ListEmptyComponent={
          isLoading ? (
            <SkeletonList count={4} />
          ) : error ? null : hasFilters ? (
            <EmptyState
              icon="filter-outline"
              title="No matches"
              message="Try adjusting your search or filter."
            />
          ) : (
            <EmptyState
              icon="cube-outline"
              title="No inventory yet"
              message="Start by scouting an item or adding one manually."
              actionLabel="Add Item"
              onAction={() => router.push('/inventory/edit')}
            />
          )
        }
        ListFooterComponent={
          loadingMore ? (
            <View style={styles.footerLoader}>
              <ActivityIndicator size="small" color={c.primary} />
            </View>
          ) : null
        }
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void fetchPage(1, 'refresh')}
            tintColor={c.primary}
            colors={[c.primary]}
          />
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  fixedHeader: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.sm,
    gap: spacing.md,
  },
  listContent: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  countLabel: {
    paddingTop: spacing.xs,
  },
  listItem: {
    paddingTop: spacing.md,
  },
  footerLoader: {
    paddingVertical: spacing.lg,
    alignItems: 'center',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  itemCard: {
    borderRadius: radius.lg,
    padding: spacing.lg,
    borderWidth: 1,
  },
  itemRow: {
    flexDirection: 'row',
    gap: spacing.md,
    alignItems: 'center',
  },
  itemContent: {
    flex: 1,
    gap: spacing.sm,
  },
  itemHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
  },
  itemTitle: {
    flex: 1,
  },
  itemMeta: {
    gap: spacing.xxs,
  },
  itemBadgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    paddingTop: spacing.xs,
  },
  itemActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    paddingTop: spacing.md,
    marginTop: spacing.md,
    borderTopWidth: 1,
  },
  inlineAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
  },
});

function InlineAction({ icon, label, color, onPress }: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  color: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      style={styles.inlineAction}
    >
      <Ionicons name={icon} size={16} color={color} />
      <Text variant="caption" color={color}>{label}</Text>
    </Pressable>
  );
}
