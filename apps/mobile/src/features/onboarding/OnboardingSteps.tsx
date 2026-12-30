import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Divider } from '../../components/Divider';
import { StatusPill } from '../../components/StatusPill';
import { Text } from '../../components/Text';
import { TextField } from '../../components/TextField';
import { radius, spacing, type ToneKey } from '../../components/theme';
import { useAppTheme } from '../../context/ThemeContext';
import type { WorkspacePlanIntent, WorkspaceUsageMode } from '../../db/localStore';
import { authStore } from '../../services/auth';
import { parseOptionalNumber } from '../../utils/money';

export type OnboardingRole = 'owner' | 'operator' | 'employee';
export type PrimaryGoal = 'source' | 'inventory' | 'listing' | 'profit';

const usageOptions: { value: WorkspaceUsageMode; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { value: 'solo', label: 'Solo', icon: 'person-outline' },
  { value: 'join', label: 'Join team', icon: 'enter-outline' },
  { value: 'team', label: 'Run team', icon: 'people-outline' },
];

const roleOptions: { value: OnboardingRole; label: string }[] = [
  { value: 'owner', label: 'Owner' },
  { value: 'operator', label: 'Operator' },
  { value: 'employee', label: 'Employee' },
];

const goalOptions: { value: PrimaryGoal; label: string; icon: keyof typeof Ionicons.glyphMap; tone: ToneKey }[] = [
  { value: 'source', label: 'Source better', icon: 'navigate-outline', tone: 'primary' },
  { value: 'inventory', label: 'Control inventory', icon: 'cube-outline', tone: 'info' },
  { value: 'listing', label: 'List faster', icon: 'pricetag-outline', tone: 'warning' },
  { value: 'profit', label: 'Track profit', icon: 'trending-up-outline', tone: 'success' },
];

const planOptions: { value: WorkspacePlanIntent; label: string; subtitle: string }[] = [
  { value: 'starter', label: 'Starter', subtitle: 'Local workflow' },
  { value: 'pro', label: 'Pro', subtitle: 'Advanced solo' },
  { value: 'team', label: 'Team', subtitle: 'Shared workspace' },
];

export function nextFinishLabel(
  usageMode: WorkspaceUsageMode,
  planIntent: WorkspacePlanIntent,
  monthlyBudget: string,
) {
  if (usageMode === 'join') {
    return authStore.isAuthenticated ? 'Finish & Join Team' : 'Finish & Sign In';
  }
  if (usageMode === 'team' || planIntent === 'team') {
    return authStore.isAuthenticated ? 'Finish & Open Admin' : 'Finish & Create Account';
  }
  const parsedBudget = parseOptionalNumber(monthlyBudget);
  if (parsedBudget !== null && parsedBudget > 0) return 'Finish & Open Budget';
  return 'Finish Setup';
}

export function WelcomeStep({ onLocal }: { onLocal: () => void }) {
  const { colors: c } = useAppTheme();
  return (
    <>
      <View style={[styles.heroPanel, { backgroundColor: c.surface, borderColor: c.borderLight }]}>
        <StatusPill label="Workspace operating system" tone="primary" />
        <Text variant="hero">Run sourcing, inventory, listings, and budgets from one workspace.</Text>
        <Text variant="body" color={c.textSecondary}>
          Set up a professional resale command center now. Sync, teams, billing, and account security are designed as first-class paths, while local mode stays available.
        </Text>
        <View style={styles.ctaStack}>
          <Button
            label="Create Free Account"
            icon="person-add-outline"
            size="lg"
            fullWidth
            onPress={() => router.push({ pathname: '/account', params: { mode: 'signup' } })}
          />
          <Button
            label="Sign In"
            icon="log-in-outline"
            variant="secondary"
            fullWidth
            onPress={() => router.push({ pathname: '/account', params: { mode: 'signin' } })}
          />
          <Button label="Continue Local" icon="phone-portrait-outline" variant="ghost" fullWidth onPress={onLocal} />
        </View>
      </View>
      <Card>
        <Text variant="bodyBold">Built for solo operators and teams.</Text>
        <View style={styles.valueRows}>
          <ValueRow icon="business-outline" title="Workspace state" text="Profile, team intent, plan fit, and budget defaults persist locally." />
          <ValueRow icon="shield-checkmark-outline" title="Consent-first data" text="Analytics and marketing data sharing are opt-in, not hidden in setup." />
          <ValueRow icon="card-outline" title="Monetization-ready" text="Plan intent, team mode, account CTAs, and budget usage are ready for billing hooks." />
        </View>
      </Card>
    </>
  );
}

export function WorkspaceStep({
  workspaceName,
  onWorkspaceName,
  usageMode,
  onUsageMode,
  role,
  onRole,
  inviteCode,
  onInviteCode,
}: {
  workspaceName: string;
  onWorkspaceName: (value: string) => void;
  usageMode: WorkspaceUsageMode;
  onUsageMode: (value: WorkspaceUsageMode) => void;
  role: OnboardingRole;
  onRole: (value: OnboardingRole) => void;
  inviteCode: string;
  onInviteCode: (value: string) => void;
}) {
  return (
    <Card>
      <Text variant="subtitle">Workspace</Text>
      <TextField label="Workspace name" value={workspaceName} onChangeText={onWorkspaceName} placeholder="Acme Resale" />
      <View style={styles.optionGrid}>
        {usageOptions.map((option) => (
          <OptionCard
            key={option.value}
            icon={option.icon}
            label={option.label}
            selected={usageMode === option.value}
            onPress={() => onUsageMode(option.value)}
          />
        ))}
      </View>
      {usageMode === 'join' ? (
        <>
          <TextField
            label="Team invite code"
            value={inviteCode}
            onChangeText={onInviteCode}
            autoCapitalize="characters"
            placeholder="SH-ABCD-1234-EF56"
          />
          <Text variant="caption">
            Your owner or manager can create this from Workspace Admin. You can also enter a code later from Account.
          </Text>
        </>
      ) : (
        <SegmentedOptions options={roleOptions} value={role} onChange={onRole} />
      )}
    </Card>
  );
}

export function BusinessStep({
  monthlyBudget,
  onMonthlyBudget,
  primaryGoal,
  onPrimaryGoal,
  planIntent,
  onPlanIntent,
}: {
  monthlyBudget: string;
  onMonthlyBudget: (value: string) => void;
  primaryGoal: PrimaryGoal;
  onPrimaryGoal: (value: PrimaryGoal) => void;
  planIntent: WorkspacePlanIntent;
  onPlanIntent: (value: WorkspacePlanIntent) => void;
}) {
  const { colors: c } = useAppTheme();
  return (
    <>
      <Card>
        <Text variant="subtitle">Business Defaults</Text>
        <TextField
          label="Monthly sourcing budget"
          value={monthlyBudget}
          onChangeText={onMonthlyBudget}
          keyboardType="decimal-pad"
          prefix="$"
          placeholder="0.00"
        />
        <Text variant="label">Primary goal</Text>
        <View style={styles.goalGrid}>
          {goalOptions.map((option) => (
            <GoalCard
              key={option.value}
              icon={option.icon}
              label={option.label}
              tone={option.tone}
              selected={primaryGoal === option.value}
              onPress={() => onPrimaryGoal(option.value)}
            />
          ))}
        </View>
      </Card>
      <Card>
        <Text variant="subtitle">Plan Fit</Text>
        <View style={styles.planGrid}>
          {planOptions.map((option) => {
            const selected = planIntent === option.value;
            return (
              <Pressable
                key={option.value}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                accessibilityLabel={`Plan fit ${option.label}`}
                onPress={() => onPlanIntent(option.value)}
                style={[
                  styles.planCard,
                  {
                    backgroundColor: selected ? c.primaryLight : c.surfaceAlt,
                    borderColor: selected ? c.primary : c.border,
                  },
                ]}
              >
                <Text variant="bodyBold" color={selected ? c.primary : c.text}>{option.label}</Text>
                <Text variant="caption">{option.subtitle}</Text>
              </Pressable>
            );
          })}
        </View>
      </Card>
    </>
  );
}

export function PrivacyStep({
  analyticsConsent,
  onAnalyticsConsent,
  marketingConsent,
  onMarketingConsent,
}: {
  analyticsConsent: boolean;
  onAnalyticsConsent: (value: boolean) => void;
  marketingConsent: boolean;
  onMarketingConsent: (value: boolean) => void;
}) {
  return (
    <Card>
      <Text variant="subtitle">Data Controls</Text>
      <Text variant="body">
        Private mode is the default. Future analytics and marketing data sharing must be explicit, revocable, and separated from core app use.
      </Text>
      <Divider />
      <ConsentRow
        title="Share anonymized business insights"
        subtitle="Helps benchmark sourcing categories, sell-through trends, and route performance."
        value={analyticsConsent}
        onChange={onAnalyticsConsent}
      />
      <Divider />
      <ConsentRow
        title="Product updates and offers"
        subtitle="Allows launch updates, pricing research, and optional partner offers."
        value={marketingConsent}
        onChange={onMarketingConsent}
      />
    </Card>
  );
}

export function LaunchStep({
  usageMode,
  planIntent,
  monthlyBudget,
  inviteCode,
}: {
  usageMode: WorkspaceUsageMode;
  planIntent: WorkspacePlanIntent;
  monthlyBudget: string;
  inviteCode: string;
}) {
  const parsedBudget = parseOptionalNumber(monthlyBudget);
  const joiningTeam = usageMode === 'join';
  const teamWorkspace = usageMode === 'team' || planIntent === 'team';

  return (
    <Card>
      <Text variant="subtitle">Launch Plan</Text>
      <Text variant="body">HaulScout is ready to open the right workspace setup path for this account.</Text>
      <View style={styles.launchList}>
        <LaunchRow
          icon={joiningTeam ? 'enter-outline' : teamWorkspace ? 'business-outline' : 'person-outline'}
          title={joiningTeam ? 'Join existing team' : teamWorkspace ? 'Organization workspace' : 'Solo workspace'}
          text={
            joiningTeam
              ? inviteCode.trim()
                ? authStore.isAuthenticated
                  ? 'Redeem the invite code now and set this as your active workspace.'
                  : 'Create or sign into an account, then the invite code will be redeemed.'
                : 'Enter the invite code from your team owner.'
              : teamWorkspace
                ? authStore.isAuthenticated
                  ? 'Open admin to create teams, roles, and invites.'
                  : 'Create an account first so teams, roles, and invites can sync.'
                : 'Start with scouting, inventory, routes, and listings.'
          }
          tone={joiningTeam || teamWorkspace ? 'primary' : 'success'}
        />
        <LaunchRow
          icon="wallet-outline"
          title={parsedBudget !== null && parsedBudget > 0 ? 'Budget setup' : 'Budget optional'}
          text={
            parsedBudget !== null && parsedBudget > 0
              ? `Open budget planning with $${parsedBudget.toFixed(2)} as the starting plan.`
              : 'Budget planning stays available from More.'
          }
          tone={parsedBudget !== null && parsedBudget > 0 ? 'warning' : 'info'}
        />
        <LaunchRow
          icon="navigate-outline"
          title="First workflow"
          text="Use Scan, Trips, Inventory, Listing Queue, Sales, and Tasks as the operating loop."
          tone="neutral"
        />
      </View>
    </Card>
  );
}

function ValueRow({ icon, title, text }: { icon: keyof typeof Ionicons.glyphMap; title: string; text: string }) {
  const { colors: c } = useAppTheme();
  return (
    <View style={styles.valueRow}>
      <Ionicons name={icon} size={20} color={c.primary} />
      <View style={styles.valueText}>
        <Text variant="bodyBold">{title}</Text>
        <Text variant="caption">{text}</Text>
      </View>
    </View>
  );
}

function LaunchRow({ icon, title, text, tone }: { icon: keyof typeof Ionicons.glyphMap; title: string; text: string; tone: ToneKey }) {
  const { colors: c, tones } = useAppTheme();
  const palette = tones[tone] ?? tones.neutral;
  return (
    <View style={[styles.launchRow, { backgroundColor: palette.bg, borderColor: palette.border }]}>
      <View style={[styles.launchIcon, { backgroundColor: c.surface }]}>
        <Ionicons name={icon} size={18} color={palette.text} />
      </View>
      <View style={styles.launchText}>
        <Text variant="bodyBold" color={palette.text}>{title}</Text>
        <Text variant="caption">{text}</Text>
      </View>
    </View>
  );
}

function ConsentRow({ title, subtitle, value, onChange }: { title: string; subtitle: string; value: boolean; onChange: (value: boolean) => void }) {
  const { colors: c } = useAppTheme();
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      accessibilityLabel={title}
      onPress={() => onChange(!value)}
      style={styles.consentRow}
    >
      <View style={styles.consentText}>
        <Text variant="bodyBold">{title}</Text>
        <Text variant="caption">{subtitle}</Text>
      </View>
      <View style={[styles.switchTrack, { backgroundColor: value ? c.primary : c.border }]}>
        <View style={[styles.switchThumb, { backgroundColor: c.surface }, value && styles.switchThumbOn]} />
      </View>
    </Pressable>
  );
}

function OptionCard({ icon, label, selected, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; selected: boolean; onPress: () => void }) {
  const { colors: c } = useAppTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={label}
      onPress={onPress}
      style={[
        styles.optionCard,
        { backgroundColor: selected ? c.primaryLight : c.surfaceAlt, borderColor: selected ? c.primary : c.border },
      ]}
    >
      <Ionicons name={icon} size={22} color={selected ? c.primary : c.textMuted} />
      <Text variant="bodyBold" color={selected ? c.primary : c.text}>{label}</Text>
    </Pressable>
  );
}

function GoalCard({ icon, label, tone, selected, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; tone: ToneKey; selected: boolean; onPress: () => void }) {
  const { colors: c, tones } = useAppTheme();
  const t = tones[tone];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={label}
      onPress={onPress}
      style={[
        styles.goalCard,
        { backgroundColor: selected ? t.bg : c.surfaceAlt, borderColor: selected ? t.border : c.border },
      ]}
    >
      <Ionicons name={icon} size={20} color={selected ? t.text : c.textMuted} />
      <Text variant="caption" color={selected ? t.text : c.textSecondary}>{label}</Text>
    </Pressable>
  );
}

function SegmentedOptions<T extends string>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange: (value: T) => void }) {
  const { colors: c } = useAppTheme();
  return (
    <View style={styles.chips}>
      {options.map((option) => {
        const selected = value === option.value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            accessibilityLabel={option.label}
            onPress={() => onChange(option.value)}
            style={[
              styles.chip,
              { backgroundColor: selected ? c.primary : c.surfaceAlt, borderColor: selected ? c.primary : c.border },
            ]}
          >
            <Text variant="caption" color={selected ? c.textInverse : c.textSecondary}>{option.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  heroPanel: {
    borderRadius: radius.xl,
    padding: spacing.xl,
    gap: spacing.lg,
    borderWidth: 1,
  },
  ctaStack: { gap: spacing.sm },
  valueRows: { gap: spacing.md },
  valueRow: { flexDirection: 'row', gap: spacing.md },
  valueText: { flex: 1, gap: spacing.xs },
  optionGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  optionCard: {
    flex: 1,
    minWidth: 96,
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: spacing.lg,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: {
    borderWidth: 1,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  goalGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  goalCard: {
    width: '48%',
    minHeight: 72,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: spacing.md,
  },
  planGrid: { gap: spacing.sm },
  planCard: {
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: spacing.xs,
  },
  consentRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  consentText: { flex: 1, gap: spacing.xs },
  switchTrack: {
    width: 48,
    height: 28,
    borderRadius: 14,
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  switchThumb: { width: 22, height: 22, borderRadius: 11 },
  switchThumbOn: { alignSelf: 'flex-end' },
  launchList: { gap: spacing.sm },
  launchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: spacing.md,
  },
  launchIcon: {
    width: 36,
    height: 36,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  launchText: { flex: 1, gap: spacing.xs },
});
