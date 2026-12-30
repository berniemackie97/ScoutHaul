import { Ionicons } from '@expo/vector-icons';
import { memo, useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Divider } from '../../components/Divider';
import { ProgressBar } from '../../components/ProgressBar';
import { StatusPill } from '../../components/StatusPill';
import { Text } from '../../components/Text';
import { spacing } from '../../components/theme';
import { useColors } from '../../context/ThemeContext';
import { formatMinutes, getScheduleInsight, isResolvedStop } from '../../domain/routes';
import type { SourcingRouteDetail, SourcingTripStop } from '../../domain/types';
import { formatMoney } from '../../utils/money';

const ACTIVE_CLOCK_INTERVAL_MS = 15_000;

function useActiveClock(active: boolean) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(new Date()), ACTIVE_CLOCK_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

export function toneColor(tone: 'success' | 'warning' | 'danger' | 'neutral', c: ReturnType<typeof useColors>): string {
  switch (tone) {
    case 'success':
      return c.success;
    case 'warning':
      return c.warning;
    case 'danger':
      return c.danger;
    default:
      return c.text;
  }
}

export const ScheduleCard = memo(function ScheduleCard({ route, active }: { route: SourcingRouteDetail; active: boolean }) {
  const c = useColors();
  const now = useActiveClock(active);
  const insight = getScheduleInsight(route, now);
  return (
    <Card style={styles.statusCard}>
      <Text variant="label">Schedule</Text>
      <Text variant="bodyBold" color={toneColor(insight.statusTone, c)}>{insight.statusText}</Text>
      <Text variant="caption" color={insight.atRiskStop ? c.danger : c.textMuted}>{insight.guidance}</Text>
    </Card>
  );
});

export const TimerBlock = memo(function TimerBlock({ stop, active }: { stop: SourcingTripStop; active: boolean }) {
  const c = useColors();
  const now = useActiveClock(active);
  const arrived = stop.actualArrivalAt ? new Date(stop.actualArrivalAt) : now;
  const elapsedMinutes = Math.max(0, (now.getTime() - arrived.getTime()) / 60000);
  const remaining = stop.estimatedDurationMinutes - elapsedMinutes;
  const isOver = remaining < 0;
  return (
    <View style={[styles.timerBlock, { backgroundColor: c.surfaceAlt }]}>
      <View>
        <Text variant="label">Elapsed</Text>
        <Text variant="metricSmall">{formatMinutes(elapsedMinutes)}</Text>
      </View>
      <View style={styles.timerRight}>
        <Text variant="label">{isOver ? 'Over Time' : 'Remaining'}</Text>
        <Text variant="metricSmall" color={isOver ? c.danger : c.success}>{formatMinutes(remaining)}</Text>
      </View>
    </View>
  );
});

export function ChecklistCard({ stop, onToggle }: { stop: SourcingTripStop; onToggle: (id: string, value: boolean) => void }) {
  const c = useColors();
  const completed = stop.checklistItems.filter((item) => item.isCompleted).length;
  const progress = stop.checklistItems.length > 0 ? completed / stop.checklistItems.length : 1;
  return (
    <Card>
      <View style={styles.checklistHeader}>
        <View>
          <Text variant="label">Checklist</Text>
          <Text variant="caption" color={c.textMuted}>{completed} of {stop.checklistItems.length} complete</Text>
        </View>
        <StatusPill label={`${Math.round(progress * 100)}%`} tone={progress === 1 ? 'success' : 'neutral'} size="sm" />
      </View>
      <ProgressBar progress={progress} color={progress === 1 ? c.success : c.primary} height={6} />
      {stop.checklistItems.map((item, index) => (
        <View key={item.id}>
          {index > 0 ? <Divider /> : null}
          <Pressable
            onPress={() => onToggle(item.id, !item.isCompleted)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: item.isCompleted }}
            style={styles.checklistRow}
          >
            <Ionicons
              name={item.isCompleted ? 'checkmark-circle' : 'ellipse-outline'}
              size={22}
              color={item.isCompleted ? c.success : c.textMuted}
            />
            <Text variant="body" style={styles.checkText}>{item.text}</Text>
            {item.isRequired ? <Text variant="label" color={c.warning}>Required</Text> : null}
          </Pressable>
        </View>
      ))}
    </Card>
  );
}

export function RouteSummaryCard({ route, onComplete }: { route: SourcingRouteDetail; onComplete: () => void }) {
  const c = useColors();
  return (
    <Card variant="elevated">
      <Text variant="subtitle">Route Summary</Text>
      <SummaryRow label="Completed stops" value={`${route.summary.completedStopCount} of ${route.summary.stopCount}`} />
      <SummaryRow label="Skipped stops" value={`${route.summary.skippedStopCount}`} />
      <SummaryRow label="Planned vs actual" value={`${route.summary.plannedMinutes} min / ${route.summary.actualMinutes} min`} />
      <SummaryRow label="Schedule variance" value={`${route.summary.scheduleVarianceMinutes >= 0 ? '+' : ''}${route.summary.scheduleVarianceMinutes} min`} />
      <SummaryRow label="Total spend" value={formatMoney(route.summary.totalPurchaseCost)} />
      <SummaryRow label="Remaining budget" value={formatMoney(route.summary.remainingBudget)} />
      <SummaryRow label="Purchases" value={`${route.summary.purchaseCount}`} />
      <Text variant="caption" color={c.textMuted}>Follow-up tasks and inventory work remain available from Tasks and Inventory.</Text>
      {route.trip.status !== 'Completed' ? (
        <Button label="Complete Route" icon="checkmark-done-outline" onPress={onComplete} />
      ) : null}
    </Card>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.summaryRow}>
      <Text variant="caption">{label}</Text>
      <Text variant="bodyBold">{value}</Text>
    </View>
  );
}

export function InlineNotice({ icon, text }: { icon: keyof typeof Ionicons.glyphMap; text: string }) {
  const c = useColors();
  return (
    <View style={[styles.inlineNotice, { backgroundColor: c.infoLight }]}>
      <Ionicons name={icon} size={18} color={c.info} />
      <Text variant="caption" color={c.info} style={styles.noticeText}>{text}</Text>
    </View>
  );
}

export function MetaItem({ icon, label, tone }: { icon: keyof typeof Ionicons.glyphMap; label: string; tone?: string }) {
  const c = useColors();
  return (
    <View style={styles.metaItem}>
      <Ionicons name={icon} size={14} color={tone ?? c.textMuted} />
      <Text variant="caption" color={tone ?? c.textMuted}>{label}</Text>
    </View>
  );
}

export function DriverAction({ icon, label, color, bg, onPress }: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  color: string;
  bg: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.actionTile, pressed && { opacity: 0.8 }]}
    >
      <View style={[styles.actionIcon, { backgroundColor: bg }]}>
        <Ionicons name={icon} size={24} color={color} />
      </View>
      <Text variant="caption">{label}</Text>
    </Pressable>
  );
}

export function updateStop(route: SourcingRouteDetail, stopId: string, patch: Partial<SourcingTripStop>): SourcingRouteDetail {
  return {
    ...route,
    stops: route.stops.map((stop) => (stop.id === stopId ? { ...stop, ...patch } : stop)),
  };
}

export function updateStopChecklist(
  route: SourcingRouteDetail,
  stopId: string,
  checklistItemId: string,
  isCompleted: boolean,
): SourcingRouteDetail {
  return {
    ...route,
    stops: route.stops.map((stop) =>
      stop.id === stopId
        ? {
            ...stop,
            checklistItems: stop.checklistItems.map((item) =>
              item.id === checklistItemId
                ? { ...item, isCompleted, completedAt: isCompleted ? new Date().toISOString() : null }
                : item,
            ),
          }
        : stop,
    ),
  };
}

export function recomputeSummary(route: SourcingRouteDetail): SourcingRouteDetail {
  const activeStops = route.stops.filter((stop) => stop.status !== 'Cancelled');
  const completed = activeStops.filter((stop) => stop.status === 'Completed');
  const actualMinutes = completed.reduce((sum, stop) => {
    if (!stop.actualArrivalAt || !stop.actualDepartureAt) return sum;
    return sum + Math.max(0, Math.round((new Date(stop.actualDepartureAt).getTime() - new Date(stop.actualArrivalAt).getTime()) / 60000));
  }, 0);
  const completedPlanned = completed.reduce((sum, stop) => sum + stop.estimatedDurationMinutes, 0);
  const allResolved = activeStops.length > 0 && activeStops.every((stop) => isResolvedStop(stop));

  return {
    ...route,
    trip: allResolved ? { ...route.trip, status: 'Completed', endedAt: route.trip.endedAt ?? new Date().toISOString() } : route.trip,
    summary: {
      ...route.summary,
      completedStopCount: completed.length,
      skippedStopCount: activeStops.filter((stop) => stop.status === 'Skipped').length,
      plannedMinutes: activeStops.reduce((sum, stop) => sum + stop.estimatedDurationMinutes, 0),
      actualMinutes,
      scheduleVarianceMinutes: actualMinutes - completedPlanned,
      status: allResolved ? 'Completed' : route.summary.status,
    },
  };
}

const styles = StyleSheet.create({
  inlineNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: 8,
    padding: spacing.md,
  },
  noticeText: { flex: 1 },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: spacing.xxs },
  timerBlock: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderRadius: 8,
    padding: spacing.md,
  },
  timerRight: { alignItems: 'flex-end' },
  statusCard: { flex: 1 },
  checklistHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  checklistRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
  },
  checkText: { flex: 1 },
  actionTile: { flex: 1, alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.sm },
  actionIcon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  summaryRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: spacing.xs },
});
