import { Ionicons } from '@expo/vector-icons';
import { memo, useCallback, useMemo, useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import { api } from '../src/api';
import { Button } from '../src/components/Button';
import { Card } from '../src/components/Card';
import { EmptyState } from '../src/components/EmptyState';
import { ErrorBanner } from '../src/components/ErrorBanner';
import { FilterChips } from '../src/components/FilterChips';
import { ListScreen } from '../src/components/Screen';
import { SkeletonList } from '../src/components/Skeleton';
import { StatusPill } from '../src/components/StatusPill';
import { Text } from '../src/components/Text';
import { TextField } from '../src/components/TextField';
import { spacing } from '../src/components/theme';
import { useColors } from '../src/context/ThemeContext';
import type { ResaleTask, WorkTaskStatus } from '../src/domain/types';
import { useApiResource } from '../src/hooks/useApiResource';
import { taskStatusTone } from '../src/utils/statusTone';

type TaskFilter = 'Active' | 'All' | 'Completed';

const filterOptions: { value: TaskFilter; label: string }[] = [
  { value: 'Active', label: 'Active' },
  { value: 'All', label: 'All' },
  { value: 'Completed', label: 'Done' },
];

const nextAction: Record<WorkTaskStatus, { label: string; status: WorkTaskStatus; icon: keyof typeof Ionicons.glyphMap }> = {
  Open: { label: 'Start', status: 'InProgress', icon: 'play-outline' },
  InProgress: { label: 'Done', status: 'Completed', icon: 'checkmark-outline' },
  Blocked: { label: 'Unblock', status: 'InProgress', icon: 'arrow-redo-outline' },
  Completed: { label: 'Reopen', status: 'Open', icon: 'refresh-outline' },
  Cancelled: { label: 'Reopen', status: 'Open', icon: 'refresh-outline' },
};

export default function TasksScreen() {
  const fetchTasks = useCallback(() => api.tasks(), []);
  const { data, error: loadError, isLoading, isRefreshing, refresh, reload } = useApiResource(fetchTasks, {
    cacheKey: 'tasks:list',
  });
  const [title, setTitle] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [filter, setFilter] = useState<TaskFilter>('Active');

  const tasks = useMemo(() => data ?? [], [data]);
  const error = actionError ?? loadError;

  const filtered = useMemo(() => {
    if (filter === 'Active') return tasks.filter((t) => t.status !== 'Completed' && t.status !== 'Cancelled');
    if (filter === 'Completed') return tasks.filter((t) => t.status === 'Completed');
    return tasks;
  }, [tasks, filter]);

  const createTask = useCallback(async () => {
    if (!title.trim()) {
      setActionError('Task title is required.');
      return;
    }
    try {
      await api.createTask({ title: title.trim(), description: null });
      setTitle('');
      setActionError(null);
      refresh();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Unable to create task.');
    }
  }, [title, refresh]);

  const updateStatus = useCallback(
    async (id: string, status: WorkTaskStatus) => {
      try {
        await api.updateTaskStatus(id, status);
        setActionError(null);
        refresh();
      } catch (e) {
        setActionError(e instanceof Error ? e.message : 'Unable to update task.');
      }
    },
    [refresh],
  );

  const deleteTask = useCallback(
    async (task: ResaleTask) => {
      try {
        await api.deleteTask(task.id);
        setActionError(null);
        refresh();
      } catch (e) {
        setActionError(e instanceof Error ? e.message : 'Unable to delete task.');
      }
    },
    [refresh],
  );

  const confirmDeleteTask = useCallback(
    (task: ResaleTask) => {
      Alert.alert('Delete task?', task.title, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => void deleteTask(task) },
      ]);
    },
    [deleteTask],
  );

  const renderItem = useCallback(
    ({ item }: { item: ResaleTask }) => (
      <View style={styles.listItem}>
        <TaskCard task={item} onUpdateStatus={updateStatus} onDelete={confirmDeleteTask} />
      </View>
    ),
    [updateStatus, confirmDeleteTask],
  );

  const header = (
    <>
      {error ? <ErrorBanner message={error} onRetry={reload} /> : null}
      <Card>
        <View style={styles.createRow}>
          <TextField
            label=""
            value={title}
            onChangeText={setTitle}
            placeholder="New task: photograph, test, ship..."
            containerStyle={styles.flex}
          />
          <Button
            label="Add"
            icon="add-outline"
            size="sm"
            disabled={!title.trim()}
            onPress={() => void createTask()}
          />
        </View>
      </Card>
      <FilterChips options={filterOptions} selected={filter} onSelect={setFilter} />
    </>
  );

  return (
    <ListScreen
      data={isLoading ? [] : filtered}
      renderItem={renderItem}
      keyExtractor={(task) => task.id}
      header={header}
      keyboardAvoiding
      listEmpty={
        isLoading ? (
          <SkeletonList count={4} />
        ) : (
          <EmptyState
            icon="checkbox-outline"
            title={filter === 'Active' ? 'No active tasks' : 'No tasks'}
            message={
              filter === 'Active'
                ? 'All caught up. Add tasks for items that need work.'
                : 'Create tasks for resale work: test, clean, photograph, list, ship.'
            }
          />
        )
      }
      refreshing={isRefreshing}
      onRefresh={refresh}
    />
  );
}

const TaskCard = memo(function TaskCard({
  task,
  onUpdateStatus,
  onDelete,
}: {
  task: ResaleTask;
  onUpdateStatus: (id: string, status: WorkTaskStatus) => void;
  onDelete: (task: ResaleTask) => void;
}) {
  const c = useColors();
  const action = nextAction[task.status];
  return (
    <Card style={styles.taskCard}>
      <View style={styles.taskHeader}>
        <View style={styles.taskInfo}>
          <Text
            variant="bodyBold"
            color={task.status === 'Completed' ? c.textMuted : undefined}
            style={task.status === 'Completed' ? styles.completed : null}
          >
            {task.title}
          </Text>
          <View style={styles.taskMeta}>
            <StatusPill label={task.status} tone={taskStatusTone(task.status)} size="sm" />
            {task.dueAt ? (
              <Text variant="caption">Due {new Date(task.dueAt).toLocaleDateString()}</Text>
            ) : null}
          </View>
        </View>
        <View style={styles.taskActions}>
          <Pressable
            onPress={() => onUpdateStatus(task.id, action.status)}
            accessibilityRole="button"
            accessibilityLabel={action.label}
            style={[styles.quickAction, { backgroundColor: c.primaryLight }]}
          >
            <Ionicons name={action.icon} size={22} color={c.primary} />
          </Pressable>
          <Pressable
            onPress={() => onDelete(task)}
            accessibilityRole="button"
            accessibilityLabel={`Delete ${task.title}`}
            style={[styles.quickAction, { backgroundColor: c.dangerLight }]}
          >
            <Ionicons name="trash-outline" size={20} color={c.danger} />
          </Pressable>
        </View>
      </View>
    </Card>
  );
});

const styles = StyleSheet.create({
  createRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.sm,
  },
  flex: {
    flex: 1,
  },
  listItem: {
    paddingTop: spacing.md,
  },
  taskCard: {
    marginBottom: 0,
  },
  taskHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  taskInfo: {
    flex: 1,
    gap: spacing.xs,
  },
  taskMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  completed: {
    textDecorationLine: 'line-through',
  },
  quickAction: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  taskActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
});
