import * as Linking from 'expo-linking';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { api } from '../src/api';
import { Button } from '../src/components/Button';
import { Card } from '../src/components/Card';
import { ErrorBanner } from '../src/components/ErrorBanner';
import { LoadingState } from '../src/components/LoadingState';
import { ProgressBar } from '../src/components/ProgressBar';
import { Screen } from '../src/components/Screen';
import { StatusPill } from '../src/components/StatusPill';
import { Text } from '../src/components/Text';
import { spacing } from '../src/components/theme';
import { useColors } from '../src/context/ThemeContext';
import {
  enqueueOperation,
  getRouteSnapshot,
  saveRouteSnapshot,
  updateRouteSnapshot,
} from '../src/db/localStore';
import {
  getBudgetGuidance,
  getCurrentStop,
  isResolvedStop,
  orderedStops,
  sourceTypeLabel,
} from '../src/domain/routes';
import type { SourcingRouteDetail, SourcingTripStop } from '../src/domain/types';
import {
  ChecklistCard,
  DriverAction,
  InlineNotice,
  MetaItem,
  recomputeSummary,
  RouteSummaryCard,
  ScheduleCard,
  TimerBlock,
  toneColor,
  updateStop,
  updateStopChecklist,
} from '../src/features/sourcing/ActiveRouteParts';
import { useConnectivity } from '../src/hooks/useConnectivity';
import { formatMoney } from '../src/utils/money';

type MapProvider = 'google' | 'apple';

export default function ActiveRouteScreen() {
  const { tripId } = useLocalSearchParams<{ tripId: string }>();
  const c = useColors();
  const connectivity = useConnectivity();
  const [route, setRoute] = useState<SourcingRouteDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [completionWarningStopId, setCompletionWarningStopId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!tripId) return;
    try {
      const detail = await api.route(tripId);
      setRoute(detail);
      await saveRouteSnapshot(detail);
      setError(null);
    } catch (e) {
      const cached = await getRouteSnapshot(tripId);
      if (cached) {
        setRoute(cached);
        setError('Offline route snapshot loaded. Changes will sync when service returns.');
      } else {
        setError(e instanceof Error ? e.message : 'Route unavailable.');
      }
    } finally {
      setIsLoading(false);
    }
  }, [tripId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function startRoute() {
    if (!tripId) return;
    await routeAction(
      () => api.startRoute(tripId),
      `/api/sourcing-trips/${tripId}/start`,
      'POST',
      {},
      (current) => ({ ...current, trip: { ...current.trip, status: 'Active', startedAt: new Date().toISOString() } }),
    );
  }

  async function pauseRoute() {
    if (!tripId) return;
    await routeAction(
      () => api.pauseRoute(tripId),
      `/api/sourcing-trips/${tripId}/pause`,
      'POST',
      {},
      (current) => ({ ...current, trip: { ...current.trip, status: 'Paused' } }),
    );
  }

  async function completeRoute() {
    if (!tripId) return;
    await routeAction(
      () => api.completeRoute(tripId),
      `/api/sourcing-trips/${tripId}/complete-route`,
      'POST',
      {},
      (current) => recomputeSummary({
        ...current,
        trip: { ...current.trip, status: 'Completed', endedAt: new Date().toISOString() },
      }),
    );
  }

  async function openNavigation(stop: SourcingTripStop, provider: MapProvider) {
    if (!tripId) return;
    await routeAction(
      () => api.navigateStop(tripId, stop.id),
      `/api/sourcing-trips/${tripId}/stops/${stop.id}/navigate`,
      'POST',
      {},
      (current) => updateStop(current, stop.id, { status: 'Navigating' }),
    );
    const destination = encodeURIComponent(stop.address);
    const url = provider === 'google'
      ? `https://www.google.com/maps/dir/?api=1&destination=${destination}`
      : `http://maps.apple.com/?daddr=${destination}`;
    await Linking.openURL(url);
    setNotice('Navigation opened. When you arrive, return here and tap I\'m Here.');
  }

  async function markArrived(stop: SourcingTripStop) {
    if (!tripId) return;
    const arrivedAt = new Date().toISOString();
    await routeAction(
      () => api.arriveAtStop(tripId, stop.id),
      `/api/sourcing-trips/${tripId}/stops/${stop.id}/arrive`,
      'POST',
      {},
      (current) => updateStop(current, stop.id, {
        status: 'InProgress',
        actualArrivalAt: stop.actualArrivalAt ?? arrivedAt,
      }),
    );
    setNotice(null);
  }

  async function completeStop(stop: SourcingTripStop, force = false) {
    if (!tripId) return;
    const hasIncompleteRequired = stop.checklistItems.some((item) => item.isRequired && !item.isCompleted);
    if (hasIncompleteRequired && !force) {
      setCompletionWarningStopId(stop.id);
      return;
    }

    const departedAt = new Date().toISOString();
    await routeAction(
      () => api.completeStop(tripId, stop.id, force),
      `/api/sourcing-trips/${tripId}/stops/${stop.id}/complete`,
      'POST',
      { force },
      (current) => {
        const next = updateStop(current, stop.id, {
          status: 'Completed',
          actualArrivalAt: stop.actualArrivalAt ?? departedAt,
          actualDepartureAt: departedAt,
        });
        return recomputeSummary(next);
      },
    );
    setCompletionWarningStopId(null);
  }

  async function skipStop(stop: SourcingTripStop) {
    if (!tripId || !stop.canBeSkipped) return;
    await routeAction(
      () => api.skipStop(tripId, stop.id),
      `/api/sourcing-trips/${tripId}/stops/${stop.id}/skip`,
      'POST',
      { reason: 'Skipped from active route workflow' },
      (current) => recomputeSummary(updateStop(current, stop.id, { status: 'Skipped' })),
    );
  }

  async function toggleChecklist(stop: SourcingTripStop, checklistItemId: string, isCompleted: boolean) {
    if (!tripId) return;
    await routeAction(
      () => api.updateChecklistItem(tripId, stop.id, checklistItemId, isCompleted),
      `/api/sourcing-trips/${tripId}/stops/${stop.id}/checklist/${checklistItemId}`,
      'PATCH',
      { isCompleted },
      (current) => updateStopChecklist(current, stop.id, checklistItemId, isCompleted),
    );
  }

  async function routeAction(
    onlineAction: () => Promise<SourcingRouteDetail>,
    endpoint: string,
    method: 'POST' | 'PATCH',
    body: unknown,
    offlineUpdate: (route: SourcingRouteDetail) => SourcingRouteDetail,
  ) {
    if (!tripId) return;

    if (connectivity.isOnline) {
      try {
        const detail = await onlineAction();
        setRoute(detail);
        await saveRouteSnapshot(detail);
        setError(null);
        return;
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Route action failed. Saved locally instead.');
      }
    }

    const updated = await updateRouteSnapshot(tripId, (current) => offlineUpdate(current));
    if (updated) {
      setRoute(updated);
      await enqueueOperation('RouteAction', endpoint, method, body);
      setError('Offline change queued for sync.');
    }
  }

  const stops = useMemo(() => route ? orderedStops(route.stops) : [], [route]);
  const currentStop = route ? getCurrentStop(route) : null;
  const currentIndex = currentStop ? stops.findIndex((stop) => stop.id === currentStop.id) : -1;
  const nextStop = currentIndex >= 0 ? stops.slice(currentIndex + 1).find((stop) => !isResolvedStop(stop)) ?? null : null;
  const budget = useMemo(() => (route ? getBudgetGuidance(route) : null), [route]);
  const isRouteActive = route?.trip.status === 'Active';

  if (isLoading) {
    return <Screen scroll={false}><LoadingState message="Loading route..." /></Screen>;
  }

  if (!route) {
    return (
      <Screen scroll={false}>
        {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
        <Text variant="body">Route not found.</Text>
      </Screen>
    );
  }

  const completedStops = route.summary.completedStopCount;
  const progress = route.summary.stopCount > 0 ? (completedStops + route.summary.skippedStopCount) / route.summary.stopCount : 0;

  return (
    <Screen edges={['top', 'left', 'right', 'bottom']}>
      <View style={styles.driverContainer}>
        {error ? <ErrorBanner message={error} /> : null}
        {notice ? <InlineNotice icon="navigate-outline" text={notice} /> : null}

        <View style={styles.topSection}>
          <View style={styles.topRow}>
            <View style={styles.titleBlock}>
              <Text variant="label" color={c.textMuted}>ACTIVE ROUTE</Text>
              <Text variant="title" numberOfLines={1}>{route.trip.name}</Text>
            </View>
            <StatusPill label={connectivity.label} tone={connectivity.isOnline ? 'success' : 'warning'} size="sm" />
          </View>
          <ProgressBar progress={progress} height={8} color={c.primary} />
          <Text variant="caption" color={c.textMuted}>
            {completedStops} of {route.summary.stopCount} stops complete
          </Text>
        </View>

        {route.trip.status !== 'Active' && route.trip.status !== 'Completed' ? (
          <Card>
            <Text variant="bodyBold">Route is {route.trip.status.toLowerCase()}.</Text>
            <Button label="Start Route" icon="play-outline" onPress={() => void startRoute()} />
          </Card>
        ) : null}

        {currentStop ? (
          <Card variant="elevated" style={styles.currentStopCard}>
            <View style={styles.currentHeader}>
              <View style={[styles.stopNumber, { backgroundColor: c.info }]}>
                <Text variant="bodyBold" color={c.textInverse}>{currentStop.plannedOrder}</Text>
              </View>
              <View style={styles.currentTitle}>
                <Text variant="label" color={c.textMuted}>CURRENT STOP</Text>
                <Text variant="subtitle" numberOfLines={2}>{currentStop.name}</Text>
                <Text variant="caption" color={c.textMuted} numberOfLines={2}>{currentStop.address}</Text>
              </View>
              <StatusPill label={currentStop.status} tone={currentStop.status === 'InProgress' ? 'success' : 'primary'} size="sm" />
            </View>

            <View style={styles.stopMeta}>
              <MetaItem icon="pricetag-outline" label={sourceTypeLabel(currentStop.sourceType)} />
              <MetaItem icon="timer-outline" label={`${currentStop.estimatedDurationMinutes} min`} />
              <MetaItem icon="flag-outline" label={currentStop.priority} />
              {currentStop.isTimeSensitive ? <MetaItem icon="alarm-outline" label="Time-sensitive" tone={c.warning} /> : null}
            </View>

            {currentStop.status === 'InProgress' ? (
              <TimerBlock stop={currentStop} active={isRouteActive} />
            ) : null}

            <View style={styles.primaryActions}>
              {currentStop.status === 'InProgress' ? (
                <Button label="Complete Stop" icon="checkmark-circle-outline" size="lg" fullWidth onPress={() => void completeStop(currentStop)} />
              ) : currentStop.status === 'Navigating' ? (
                <Button label="I'm Here" icon="location-outline" size="lg" fullWidth onPress={() => void markArrived(currentStop)} />
              ) : (
                <>
                  <Button label="Navigate" icon="navigate-outline" size="lg" fullWidth onPress={() => void openNavigation(currentStop, 'google')} />
                  <View style={styles.mapRow}>
                    <Button label="Google Maps" icon="map-outline" variant="secondary" onPress={() => void openNavigation(currentStop, 'google')} />
                    <Button label="Apple Maps" icon="map-outline" variant="secondary" onPress={() => void openNavigation(currentStop, 'apple')} />
                  </View>
                </>
              )}
              {currentStop.canBeSkipped && currentStop.status !== 'InProgress' ? (
                <Button label="Skip Optional Stop" icon="play-skip-forward-outline" variant="ghost" onPress={() => void skipStop(currentStop)} />
              ) : null}
            </View>
          </Card>
        ) : (
          <RouteSummaryCard route={route} onComplete={() => void completeRoute()} />
        )}

        {completionWarningStopId && currentStop?.id === completionWarningStopId ? (
          <Card>
            <Text variant="bodyBold" color={c.warning}>Required checklist items are still open.</Text>
            <Text variant="caption" color={c.textMuted}>You can finish them now or complete the stop anyway.</Text>
            <Button label="Complete Anyway" icon="warning-outline" variant="secondary" onPress={() => void completeStop(currentStop, true)} />
          </Card>
        ) : null}

        {budget ? (
          <View style={styles.statusGrid}>
            <ScheduleCard route={route} active={isRouteActive} />
            <Card style={styles.statusCard}>
              <Text variant="label">Budget</Text>
              <Text variant="bodyBold" color={toneColor(budget.tone, c)}>{formatMoney(route.summary.remainingBudget)}</Text>
              <ProgressBar progress={budget.ratio} color={toneColor(budget.tone, c)} height={6} />
              <Text variant="caption" color={c.textMuted}>{budget.text}</Text>
            </Card>
          </View>
        ) : null}

        {currentStop?.status === 'InProgress' ? (
          <ChecklistCard stop={currentStop} onToggle={(itemId, value) => void toggleChecklist(currentStop, itemId, value)} />
        ) : null}

        {currentStop ? (
          <View style={styles.shortcutGrid}>
            <DriverAction
              icon="scan-outline"
              label="Scout"
              color={c.primary}
              bg={c.primaryLight}
              onPress={() => router.push({
                pathname: '/scanner',
                params: { sourcingTripId: route.trip.id, sourcingTripStopId: currentStop.id },
              })}
            />
            <DriverAction
              icon="add-circle-outline"
              label="Purchase"
              color={c.success}
              bg={c.successLight}
              onPress={() => router.push({
                pathname: '/inventory/edit',
                params: { sourcingTripId: route.trip.id, sourcingTripStopId: currentStop.id },
              })}
            />
            <DriverAction
              icon="calculator-outline"
              label="Deal"
              color={c.info}
              bg={c.infoLight}
              onPress={() => router.push('/deal-analyzer')}
            />
            <DriverAction
              icon="checkbox-outline"
              label="Tasks"
              color={c.accent}
              bg={c.accentLight}
              onPress={() => router.push('/tasks')}
            />
          </View>
        ) : null}

        {nextStop ? (
          <Card>
            <Text variant="label">Next Stop</Text>
            <Text variant="bodyBold">{nextStop.plannedOrder}. {nextStop.name}</Text>
            <Text variant="caption" color={c.textMuted}>{nextStop.estimatedDurationMinutes} min · {sourceTypeLabel(nextStop.sourceType)}</Text>
          </Card>
        ) : null}

        <View style={styles.bottomBar}>
          {route.trip.status === 'Active' ? (
            <Button label="Pause Route" icon="pause-circle-outline" variant="secondary" fullWidth onPress={() => void pauseRoute()} />
          ) : null}
          {/* Ends the whole trip, sits directly under Pause, and had no confirmation — while every
              delete on the trips screens asks first. A mis-tap here closes out a sourcing run. */}
          <Button
            label="End Route"
            icon="stop-circle-outline"
            variant="danger"
            fullWidth
            onPress={() =>
              Alert.alert(
                'End this route?',
                'The trip will be closed out. Stops you have not visited stay unvisited.',
                [
                  { text: 'Keep going', style: 'cancel' },
                  { text: 'End route', style: 'destructive', onPress: () => void completeRoute() },
                ],
              )
            }
          />
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  driverContainer: { flex: 1, gap: spacing.md },
  topSection: { gap: spacing.xs, paddingTop: spacing.md },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: spacing.md },
  titleBlock: { flex: 1, gap: spacing.xs },
  currentStopCard: { gap: spacing.md },
  currentHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  stopNumber: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  currentTitle: { flex: 1, gap: spacing.xxs },
  stopMeta: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  primaryActions: { gap: spacing.sm },
  mapRow: { flexDirection: 'row', gap: spacing.sm },
  statusGrid: { flexDirection: 'row', gap: spacing.sm },
  statusCard: { flex: 1 },
  shortcutGrid: { flexDirection: 'row', gap: spacing.sm },
  bottomBar: { marginTop: 'auto', gap: spacing.sm, paddingBottom: spacing.md },
});
