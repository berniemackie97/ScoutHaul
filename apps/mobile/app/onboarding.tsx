import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { api } from '../src/api';
import { Button } from '../src/components/Button';
import { Card } from '../src/components/Card';
import { ProgressBar } from '../src/components/ProgressBar';
import { Screen } from '../src/components/Screen';
import { Text } from '../src/components/Text';
import { spacing } from '../src/components/theme';
import { useAppTheme } from '../src/context/ThemeContext';
import { saveWorkspaceProfile, type WorkspacePlanIntent, type WorkspaceUsageMode } from '../src/db/localStore';
import {
  BusinessStep,
  LaunchStep,
  nextFinishLabel,
  PrivacyStep,
  WelcomeStep,
  WorkspaceStep,
  type OnboardingRole,
  type PrimaryGoal,
} from '../src/features/onboarding/OnboardingSteps';
import { authStore } from '../src/services/auth';
import { setActiveOrganizationId } from '../src/services/workspaceSession';
import { parseOptionalNumber } from '../src/utils/money';

const steps = ['Welcome', 'Workspace', 'Business', 'Privacy', 'Launch'];
const ONBOARDING_DRAFT_KEY = 'haulscout.onboardingDraft';

type OnboardingDraft = {
  step: number;
  workspaceName: string;
  usageMode: WorkspaceUsageMode;
  role: OnboardingRole;
  inviteCode: string;
  monthlyBudget: string;
  primaryGoal: PrimaryGoal;
  planIntent: WorkspacePlanIntent;
  analyticsConsent: boolean;
  marketingConsent: boolean;
};

export default function OnboardingScreen() {
  const { colors: c } = useAppTheme();
  const [step, setStep] = useState(0);
  const [workspaceName, setWorkspaceName] = useState('My resale workspace');
  const [usageMode, setUsageMode] = useState<WorkspaceUsageMode>('solo');
  const [role, setRole] = useState<OnboardingRole>('owner');
  const [inviteCode, setInviteCode] = useState('');
  const [monthlyBudget, setMonthlyBudget] = useState('');
  const [primaryGoal, setPrimaryGoal] = useState<PrimaryGoal>('source');
  const [planIntent, setPlanIntent] = useState<WorkspacePlanIntent>('starter');
  const [analyticsConsent, setAnalyticsConsent] = useState(false);
  const [marketingConsent, setMarketingConsent] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let active = true;
    void AsyncStorage.getItem(ONBOARDING_DRAFT_KEY)
      .then((raw) => {
        if (!active || !raw) return;
        const draft = JSON.parse(raw) as Partial<OnboardingDraft>;
        if (typeof draft.step === 'number' && draft.step >= 0 && draft.step < steps.length) setStep(draft.step);
        if (typeof draft.workspaceName === 'string') setWorkspaceName(draft.workspaceName);
        if (draft.usageMode) setUsageMode(draft.usageMode);
        if (draft.role) setRole(draft.role);
        if (typeof draft.inviteCode === 'string') setInviteCode(draft.inviteCode);
        if (typeof draft.monthlyBudget === 'string') setMonthlyBudget(draft.monthlyBudget);
        if (draft.primaryGoal) setPrimaryGoal(draft.primaryGoal);
        if (draft.planIntent) setPlanIntent(draft.planIntent);
        if (typeof draft.analyticsConsent === 'boolean') setAnalyticsConsent(draft.analyticsConsent);
        if (typeof draft.marketingConsent === 'boolean') setMarketingConsent(draft.marketingConsent);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setHydrated(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    const draft: OnboardingDraft = {
      step,
      workspaceName,
      usageMode,
      role,
      inviteCode,
      monthlyBudget,
      primaryGoal,
      planIntent,
      analyticsConsent,
      marketingConsent,
    };
    void AsyncStorage.setItem(ONBOARDING_DRAFT_KEY, JSON.stringify(draft)).catch(() => undefined);
  }, [
    hydrated,
    step,
    workspaceName,
    usageMode,
    role,
    inviteCode,
    monthlyBudget,
    primaryGoal,
    planIntent,
    analyticsConsent,
    marketingConsent,
  ]);

  async function finish(skipped = false) {
    setIsSaving(true);
    setMessage(null);

    try {
      const parsedBudget = parseOptionalNumber(monthlyBudget);
      const normalizedInviteCode = inviteCode.trim();

      if (!skipped && usageMode === 'join' && normalizedInviteCode.length === 0) {
        setMessage('Enter the invite code from your team owner.');
        return;
      }

      await saveWorkspaceProfile({
        onboardingCompleted: true,
        onboardingSkipped: skipped,
        workspaceName: skipped ? 'My resale workspace' : workspaceName,
        usageMode: skipped ? 'solo' : usageMode,
        role: skipped || usageMode === 'join' ? 'employee' : role,
        monthlySourcingBudget: skipped ? null : parsedBudget,
        primaryGoal: skipped ? 'source' : primaryGoal,
        planIntent: skipped ? 'starter' : planIntent,
        pendingInviteCode: !skipped && usageMode === 'join' ? normalizedInviteCode : null,
        analyticsConsent: skipped ? false : analyticsConsent,
        marketingConsent: skipped ? false : marketingConsent,
      });
      await AsyncStorage.removeItem(ONBOARDING_DRAFT_KEY).catch(() => undefined);

      if (skipped) {
        router.replace('/(tabs)');
        return;
      }

      if (usageMode === 'join') {
        if (!authStore.isAuthenticated) {
          router.replace({ pathname: '/account', params: { mode: 'signup' } });
          return;
        }
        const result = await api.redeemOrganizationInviteCode(normalizedInviteCode);
        await setActiveOrganizationId(result.organization.id);
        await saveWorkspaceProfile({
          accountMode: 'signedIn',
          joinedOrganizationId: result.organization.id,
          joinedTeamId: result.teamId ?? null,
          pendingInviteCode: null,
        });
        router.replace('/(tabs)');
        return;
      }

      const teamWorkspace = usageMode === 'team' || planIntent === 'team';
      if (teamWorkspace && !authStore.isAuthenticated) {
        router.replace({ pathname: '/account', params: { mode: 'signup' } });
        return;
      }
      if (teamWorkspace) {
        router.replace('/workspace-admin');
        return;
      }
      if (parsedBudget !== null && parsedBudget > 0) {
        router.replace('/budget');
        return;
      }
      router.replace('/(tabs)');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to finish setup.');
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Screen edges={['top', 'left', 'right', 'bottom']}>
      <View style={styles.header}>
        <View style={[styles.brandMark, { backgroundColor: c.primary }]}>
          <Ionicons name="compass-outline" size={26} color={c.textInverse} />
        </View>
        <View style={styles.headerText}>
          <Text variant="title">Set up HaulScout</Text>
          <Text variant="caption" color={c.textMuted}>Workspace-first, account-optional.</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Continue local" onPress={() => void finish(true)} hitSlop={8}>
          <Text variant="caption" color={c.primary}>Local</Text>
        </Pressable>
      </View>

      <View style={styles.progressBlock}>
        <ProgressBar progress={(step + 1) / steps.length} height={8} />
        <Text variant="caption" color={c.textMuted}>{steps[step]} · {step + 1} of {steps.length}</Text>
      </View>

      {message ? (
        <Card>
          <Text variant="bodyBold" color={c.warning}>{message}</Text>
        </Card>
      ) : null}

      {step === 0 ? (
        <WelcomeStep onLocal={() => void finish(true)} />
      ) : step === 1 ? (
        <WorkspaceStep
          workspaceName={workspaceName}
          onWorkspaceName={setWorkspaceName}
          usageMode={usageMode}
          onUsageMode={setUsageMode}
          role={role}
          onRole={setRole}
          inviteCode={inviteCode}
          onInviteCode={setInviteCode}
        />
      ) : step === 2 ? (
        <BusinessStep
          monthlyBudget={monthlyBudget}
          onMonthlyBudget={setMonthlyBudget}
          primaryGoal={primaryGoal}
          onPrimaryGoal={setPrimaryGoal}
          planIntent={planIntent}
          onPlanIntent={setPlanIntent}
        />
      ) : step === 3 ? (
        <PrivacyStep
          analyticsConsent={analyticsConsent}
          onAnalyticsConsent={setAnalyticsConsent}
          marketingConsent={marketingConsent}
          onMarketingConsent={setMarketingConsent}
        />
      ) : (
        <LaunchStep
          usageMode={usageMode}
          planIntent={planIntent}
          monthlyBudget={monthlyBudget}
          inviteCode={inviteCode}
        />
      )}

      <View style={styles.footer}>
        {step > 0 ? (
          <Button label="Back" icon="chevron-back-outline" variant="secondary" onPress={() => setStep((value) => Math.max(0, value - 1))} />
        ) : null}
        <Button
          label={step === steps.length - 1 ? (isSaving ? 'Saving...' : nextFinishLabel(usageMode, planIntent, monthlyBudget)) : 'Continue'}
          icon={step === steps.length - 1 ? 'checkmark-circle-outline' : 'chevron-forward-outline'}
          fullWidth={step === 0}
          disabled={isSaving}
          onPress={step === steps.length - 1 ? () => void finish(false) : () => setStep((value) => Math.min(steps.length - 1, value + 1))}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  brandMark: {
    width: 48,
    height: 48,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerText: {
    flex: 1,
    gap: spacing.xs,
  },
  progressBlock: {
    gap: spacing.xs,
  },
  footer: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: 'auto',
  },
});
