import { Ionicons } from '@expo/vector-icons';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../../components/Text';
import { radius, spacing } from '../../components/theme';
import { useAppTheme } from '../../context/ThemeContext';
import { AccountHeader } from './AccountHeader';
import { InvitePanel } from './InvitePanel';

type SignedInAccountViewProps = {
  topInset: number;
  bottomInset: number;
  displayName?: string | null;
  email?: string | null;
  inviteCode: string;
  onChangeInviteCode: (value: string) => void;
  isJoiningTeam: boolean;
  onJoinTeam: () => void;
  message: string | null;
  isSigningOut: boolean;
  onBackToApp: () => void;
  onSignOut: () => void;
};

export function SignedInAccountView({
  topInset,
  bottomInset,
  displayName,
  email,
  inviteCode,
  onChangeInviteCode,
  isJoiningTeam,
  onJoinTeam,
  message,
  isSigningOut,
  onBackToApp,
  onSignOut,
}: SignedInAccountViewProps) {
  const { colors: c } = useAppTheme();

  return (
    <View style={[styles.container, { backgroundColor: c.background }]}>
      <AccountHeader title="Your Account" topInset={topInset} />

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: bottomInset + spacing.xxl }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.accountCard, { backgroundColor: c.surface, borderColor: c.border }]}>
          <View style={[styles.avatarCircle, { backgroundColor: c.primaryLight }]}>
            <Ionicons name="person" size={28} color={c.primary} />
          </View>
          <View style={styles.accountInfo}>
            {displayName ? <Text variant="bodyBold">{displayName}</Text> : null}
            {email ? <Text variant="caption" color={c.textSecondary}>{email}</Text> : null}
            <View style={styles.authBadge}>
              <Ionicons name="checkmark-circle" size={14} color={c.success} />
              <Text variant="label" color={c.success}>Signed in</Text>
            </View>
          </View>
        </View>

        <InvitePanel
          inviteCode={inviteCode}
          onChangeCode={onChangeInviteCode}
          isJoining={isJoiningTeam}
          isAuthenticated
          onJoin={onJoinTeam}
        />

        {message ? (
          <View style={[styles.messageBanner, { backgroundColor: c.dangerLight, borderColor: c.danger }]}>
            <Ionicons name="alert-circle" size={18} color={c.danger} />
            <Text variant="caption" color={c.danger} style={styles.messageText}>{message}</Text>
          </View>
        ) : null}

        <Pressable
          accessibilityRole="button"
          onPress={onBackToApp}
          style={({ pressed }) => [
            styles.submitButton,
            { backgroundColor: c.primary },
            pressed && { backgroundColor: c.primaryPressed },
          ]}
        >
          <View style={styles.submitInner}>
            <Ionicons name="arrow-back" size={18} color="#FFFFFF" />
            <Text variant="bodyBold" color="#FFFFFF">Back to App</Text>
          </View>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          onPress={onSignOut}
          disabled={isSigningOut}
          style={({ pressed }) => [
            styles.localButton,
            { borderColor: c.danger, backgroundColor: pressed ? c.dangerLight : c.surface },
            isSigningOut && styles.disabled,
          ]}
        >
          {isSigningOut ? (
            <ActivityIndicator size="small" color={c.danger} />
          ) : (
            <View style={styles.localButtonInner}>
              <Ionicons name="log-out-outline" size={20} color={c.danger} />
              <View style={styles.localTextBlock}>
                <Text variant="bodyBold" color={c.danger}>Sign Out</Text>
                <Text variant="caption" color={c.textMuted}>Data stays on device</Text>
              </View>
            </View>
          )}
        </Pressable>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollView: { flex: 1 },
  scrollContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    gap: spacing.md,
  },
  accountCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
  },
  avatarCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  accountInfo: {
    flex: 1,
    gap: spacing.xxs,
  },
  authBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
    marginTop: spacing.xxs,
  },
  messageBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  messageText: { flex: 1, lineHeight: 18 },
  submitButton: {
    minHeight: 52,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  disabled: { opacity: 0.5 },
  localButton: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.md,
  },
  localButtonInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  localTextBlock: { flex: 1, gap: 2 },
});
