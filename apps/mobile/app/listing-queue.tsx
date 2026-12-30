import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { memo, useCallback, useMemo, useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import { api } from '../src/api';
import { listingUpdateFrom } from '../src/api/commerce';
import { Button } from '../src/components/Button';
import { Card } from '../src/components/Card';
import { EmptyState } from '../src/components/EmptyState';
import { ErrorBanner } from '../src/components/ErrorBanner';
import { FilterChips } from '../src/components/FilterChips';
import { ListScreen } from '../src/components/Screen';
import { SectionHeader } from '../src/components/SectionHeader';
import { SkeletonList } from '../src/components/Skeleton';
import { StatusPill } from '../src/components/StatusPill';
import { Text } from '../src/components/Text';
import { spacing } from '../src/components/theme';
import { useAppTheme } from '../src/context/ThemeContext';
import type { InventoryItem, InventoryStatus, Listing, ListingStatus } from '../src/domain/types';
import { invalidateResourceCache, useApiResource } from '../src/hooks/useApiResource';
import { formatMoney } from '../src/utils/money';
import { listingReadinessTone, listingStatusTone } from '../src/utils/statusTone';

type ListingFilter = 'All' | 'Ready' | ListingStatus;

const filterOptions: { value: ListingFilter; label: string }[] = [
  { value: 'All', label: 'All' },
  { value: 'Ready', label: 'Ready' },
  { value: 'Draft', label: 'Draft' },
  { value: 'Active', label: 'Active' },
  { value: 'Sold', label: 'Sold' },
  { value: 'Ended', label: 'Ended' },
];

const unlistedStatuses: InventoryStatus[] = [
  'Purchased',
  'NeedsCleaning',
  'NeedsTesting',
  'NeedsPhotos',
  'ReadyToList',
];

const statusOrder: ListingStatus[] = ['Draft', 'Active', 'Sold', 'Ended', 'Cancelled'];

type QueueRow =
  | { kind: 'section'; key: string; title: string; badge: string; tone: ReturnType<typeof listingStatusTone> }
  | { kind: 'ready'; key: string; item: InventoryItem }
  | { kind: 'listing'; key: string; listing: Listing };

export default function ListingQueueScreen() {
  const [filter, setFilter] = useState<ListingFilter>('All');
  const [actionError, setActionError] = useState<string | null>(null);

  const fetchQueue = useCallback(async (signal: AbortSignal) => {
    const [listings, readyPage] = await Promise.all([
      api.listings(),
      api.browseInventory({ needsBenchWork: true, page: 1, pageSize: 50, desc: true }, { signal }),
    ]);
    return { listings, readyInventory: readyPage.items };
  }, []);

  const { data, error: loadError, isLoading, isRefreshing, refresh, reload } = useApiResource(fetchQueue, {
    cacheKey: 'listings:queue',
  });

  const listings = useMemo(() => data?.listings ?? [], [data?.listings]);
  const readyInventory = useMemo(() => data?.readyInventory ?? [], [data?.readyInventory]);
  const error = actionError ?? loadError;

  const readyItems = useMemo(() => {
    const listedItemIds = new Set(listings.map((listing) => listing.inventoryItemId));
    return readyInventory.filter((item) => unlistedStatuses.includes(item.status) && !listedItemIds.has(item.id));
  }, [readyInventory, listings]);

  const rows = useMemo<QueueRow[]>(() => {
    const out: QueueRow[] = [];
    const showReadyItems = filter === 'All' || filter === 'Ready';
    if (showReadyItems && readyItems.length > 0) {
      out.push({
        kind: 'section',
        key: 'section:ready',
        title: `Ready to list (${readyItems.length})`,
        badge: 'Inventory',
        tone: 'primary',
      });
      for (const item of readyItems) {
        out.push({ kind: 'ready', key: `ready:${item.id}`, item });
      }
    }

    const filteredListings = filter === 'All' || filter === 'Ready'
      ? listings
      : listings.filter((listing) => listing.status === filter);

    const grouped: Partial<Record<ListingStatus, Listing[]>> = {};
    for (const listing of filteredListings) {
      (grouped[listing.status] ??= []).push(listing);
    }

    for (const status of statusOrder) {
      const group = grouped[status];
      if (!group?.length) continue;
      out.push({
        kind: 'section',
        key: `section:${status}`,
        title: `${status} listings (${group.length})`,
        badge: status,
        tone: listingStatusTone(status),
      });
      for (const listing of group) {
        out.push({ kind: 'listing', key: `listing:${listing.id}`, listing });
      }
    }
    return out;
  }, [filter, readyItems, listings]);

  const createDraftListing = useCallback(
    async (item: InventoryItem) => {
      const listPrice = item.estimatedSalePrice ?? item.sellerAskingPrice ?? item.purchasePrice;
      if (!listPrice || listPrice <= 0) {
        setActionError('Set an estimated sale price before creating a listing draft.');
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
        setActionError(null);
        invalidateResourceCache('listings:');
        refresh();
      } catch (e) {
        setActionError(e instanceof Error ? e.message : 'Unable to create listing draft.');
      }
    },
    [refresh],
  );

  const markListed = useCallback(
    async (listing: Listing) => {
      try {
        await api.markListingListed(listing.id);
        setActionError(null);
        invalidateResourceCache('listings:');
        refresh();
      } catch (e) {
        setActionError(e instanceof Error ? e.message : 'Unable to mark listing active.');
      }
    },
    [refresh],
  );

  const endListing = useCallback(
    async (listing: Listing) => {
      try {
        await api.updateListing(listing.id, listingUpdateFrom(listing, { status: 'Ended' }));
        setActionError(null);
        invalidateResourceCache('listings:');
        refresh();
      } catch (e) {
        setActionError(e instanceof Error ? e.message : 'Unable to end listing.');
      }
    },
    [refresh],
  );

  const deleteListing = useCallback(
    async (id: string) => {
      try {
        await api.deleteListing(id);
        setActionError(null);
        invalidateResourceCache('listings:');
        refresh();
      } catch (e) {
        setActionError(e instanceof Error ? e.message : 'Unable to delete listing.');
      }
    },
    [refresh],
  );

  const confirmDeleteListing = useCallback(
    (listing: Listing) => {
      Alert.alert(
        'Delete listing?',
        listing.inventoryItemTitle || listing.platform,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Delete', style: 'destructive', onPress: () => void deleteListing(listing.id) },
        ],
      );
    },
    [deleteListing],
  );

  const renderItem = useCallback(
    ({ item }: { item: QueueRow }) => {
      if (item.kind === 'section') {
        return (
          <View style={styles.sectionHeader}>
            <SectionHeader
              title={item.title}
              trailing={<StatusPill label={item.badge} tone={item.tone} size="sm" />}
            />
          </View>
        );
      }
      if (item.kind === 'ready') {
        return <ReadyItemCard item={item.item} onDraft={createDraftListing} />;
      }
      return (
        <ListingCard
          listing={item.listing}
          onMarkListed={markListed}
          onEnd={endListing}
          onDelete={confirmDeleteListing}
        />
      );
    },
    [createDraftListing, markListed, endListing, confirmDeleteListing],
  );

  const header = (
    <>
      <View style={styles.header}>
        <Text variant="title">Listing Queue</Text>
        <Button label="Inventory" icon="cube-outline" size="sm" variant="secondary" onPress={() => router.push('/(tabs)/inventory')} />
      </View>
      {error ? <ErrorBanner message={error} onRetry={reload} /> : null}
      <FilterChips options={filterOptions} selected={filter} onSelect={setFilter} />
    </>
  );

  return (
    <ListScreen
      data={isLoading ? [] : rows}
      renderItem={renderItem}
      keyExtractor={(row) => row.key}
      header={header}
      listEmpty={
        isLoading ? (
          <SkeletonList count={3} />
        ) : (
          <EmptyState
            icon="pricetags-outline"
            title="No listing work"
            message="Items with unlisted inventory statuses and listing drafts appear here."
            actionLabel="View Inventory"
            onAction={() => router.push('/(tabs)/inventory')}
          />
        )
      }
      refreshing={isRefreshing}
      onRefresh={refresh}
    />
  );
}

const ReadyItemCard = memo(function ReadyItemCard({
  item,
  onDraft,
}: {
  item: InventoryItem;
  onDraft: (item: InventoryItem) => void;
}) {
  const { colors: c } = useAppTheme();
  return (
    <Card style={styles.listingCard}>
      <View style={styles.listingHeader}>
        <View style={styles.listingInfo}>
          <Text variant="bodyBold" numberOfLines={1}>{item.title}</Text>
          <Text variant="caption" color={c.textMuted}>
            Cost {formatMoney(item.purchasePrice ?? item.sellerAskingPrice)} · Value {formatMoney(item.estimatedSalePrice)}
          </Text>
        </View>
        <StatusPill label={item.status} tone={listingReadinessTone(item.status)} size="sm" />
      </View>
      <View style={styles.actions}>
        <QueueAction icon="create-outline" label="Open" color={c.primary} onPress={() => router.push(`/inventory/${item.id}`)} />
        <QueueAction icon="pricetag-outline" label="Draft" color={c.info} onPress={() => onDraft(item)} />
      </View>
    </Card>
  );
});

const ListingCard = memo(function ListingCard({
  listing,
  onMarkListed,
  onEnd,
  onDelete,
}: {
  listing: Listing;
  onMarkListed: (listing: Listing) => void;
  onEnd: (listing: Listing) => void;
  onDelete: (listing: Listing) => void;
}) {
  const { colors: c } = useAppTheme();
  return (
    <Card style={styles.listingCard}>
      <View style={styles.listingHeader}>
        <View style={styles.listingInfo}>
          <Text variant="bodyBold" numberOfLines={1}>
            {listing.inventoryItemTitle || listing.platform}
          </Text>
          <Text variant="caption" color={c.textMuted}>{listing.platform}</Text>
        </View>
        <View style={styles.priceBlock}>
          <Text variant="metricSmall">{formatMoney(listing.listPrice)}</Text>
          <StatusPill label={listing.status} tone={listingStatusTone(listing.status)} size="sm" />
        </View>
      </View>
      {listing.listingUrl ? (
        <Text variant="caption" numberOfLines={1}>{listing.listingUrl}</Text>
      ) : (
        <Text variant="caption" color={c.textMuted}>No listing URL set</Text>
      )}
      <View style={styles.actions}>
        <QueueAction icon="cube-outline" label="Item" color={c.primary} onPress={() => router.push(`/inventory/${listing.inventoryItemId}`)} />
        {listing.status === 'Draft' ? (
          <QueueAction icon="cloud-upload-outline" label="Active" color={c.success} onPress={() => onMarkListed(listing)} />
        ) : null}
        {listing.status === 'Active' ? (
          <QueueAction icon="stop-circle-outline" label="End" color={c.warning} onPress={() => onEnd(listing)} />
        ) : null}
        {listing.status === 'Active' || listing.status === 'Draft' ? (
          <QueueAction
            icon="cash-outline"
            label="Sold"
            color={c.success}
            onPress={() =>
              router.push({
                pathname: '/record-sale',
                params: {
                  inventoryItemId: listing.inventoryItemId,
                  listingId: listing.id,
                  title: listing.inventoryItemTitle,
                  platform: listing.platform,
                  listPrice: String(listing.listPrice),
                },
              })
            }
          />
        ) : null}
        <QueueAction icon="trash-outline" label="Delete" color={c.danger} onPress={() => onDelete(listing)} />
      </View>
    </Card>
  );
});

function QueueAction({ icon, label, color, onPress }: {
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
      style={styles.queueAction}
    >
      <Ionicons name={icon} size={16} color={color} />
      <Text variant="caption" color={color}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.md,
  },
  sectionHeader: {
    paddingTop: spacing.md,
  },
  listingCard: {
    marginTop: spacing.sm,
  },
  listingHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: spacing.md,
  },
  listingInfo: {
    flex: 1,
    gap: spacing.xxs,
  },
  priceBlock: {
    alignItems: 'flex-end',
    gap: spacing.xs,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    paddingTop: spacing.sm,
  },
  queueAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
  },
});
