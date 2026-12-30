import { FlashList, type FlashListProps } from '@shopify/flash-list';
import { PropsWithChildren, type ReactElement } from 'react';
import { KeyboardAvoidingView, Platform, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { spacing } from './theme';
import { useColors } from '../context/ThemeContext';

type Edge = 'top' | 'bottom' | 'left' | 'right';

type ScreenProps = PropsWithChildren<{
  scroll?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  edges?: Edge[];
  keyboardAvoiding?: boolean;
}>;

export function Screen({ children, scroll = true, refreshing, onRefresh, edges, keyboardAvoiding = true }: ScreenProps) {
  const c = useColors();
  const insets = useSafeAreaInsets();

  const content = scroll ? (
    <ScrollView
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      refreshControl={
        onRefresh ? (
          <RefreshControl
            refreshing={refreshing ?? false}
            onRefresh={onRefresh}
            tintColor={c.primary}
            colors={[c.primary]}
          />
        ) : undefined
      }
    >
      {children}
    </ScrollView>
  ) : (
    <View style={styles.content}>{children}</View>
  );

  const inner = keyboardAvoiding ? (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={Platform.OS === 'ios' ? insets.top + 44 : 0}
    >
      {content}
    </KeyboardAvoidingView>
  ) : content;

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: c.background }]} edges={edges}>
      {inner}
    </SafeAreaView>
  );
}

type ListScreenProps<T> = {
  data: T[];
  renderItem: FlashListProps<T>['renderItem'];
  keyExtractor: (item: T, index: number) => string;
  header?: ReactElement | null;
  listHeader?: ReactElement | null;
  listFooter?: ReactElement | null;
  listEmpty?: ReactElement | null;
  refreshing?: boolean;
  onRefresh?: () => void;
  onEndReached?: () => void;
  onEndReachedThreshold?: number;
  edges?: Edge[];
  keyboardAvoiding?: boolean;
};

/**
 * Virtualized screen built on FlashList with consistent safe-area, pull-to-refresh,
 * and spacing. Use `header` for fixed controls above the list (such as search inputs
 * that must not blur as rows update) and `listHeader` for scrollable header content.
 */
export function ListScreen<T>({
  data,
  renderItem,
  keyExtractor,
  header,
  listHeader,
  listFooter,
  listEmpty,
  refreshing,
  onRefresh,
  onEndReached,
  onEndReachedThreshold = 0.4,
  edges,
  keyboardAvoiding = false,
}: ListScreenProps<T>) {
  const c = useColors();
  const insets = useSafeAreaInsets();

  const body = (
    <View style={styles.flex}>
      {header ? <View style={styles.fixedHeader}>{header}</View> : null}
      <FlashList
        data={data}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
        ListHeaderComponent={listHeader ?? undefined}
        ListFooterComponent={listFooter ?? undefined}
        ListEmptyComponent={listEmpty ?? undefined}
        contentContainerStyle={styles.listContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        onEndReached={onEndReached}
        onEndReachedThreshold={onEndReachedThreshold}
        refreshControl={
          onRefresh ? (
            <RefreshControl
              refreshing={refreshing ?? false}
              onRefresh={onRefresh}
              tintColor={c.primary}
              colors={[c.primary]}
            />
          ) : undefined
        }
      />
    </View>
  );

  const inner = keyboardAvoiding ? (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={Platform.OS === 'ios' ? insets.top + 44 : 0}
    >
      {body}
    </KeyboardAvoidingView>
  ) : body;

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: c.background }]} edges={edges}>
      {inner}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
  },
  content: {
    flexGrow: 1,
    padding: spacing.lg,
    paddingBottom: spacing.xxl,
    gap: spacing.md,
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
});
