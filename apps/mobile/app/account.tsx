import * as WebBrowser from 'expo-web-browser';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../src/api';
import { appConfig } from '../src/config';
import { getWorkspaceProfile, saveWorkspaceProfile } from '../src/db/localStore';
import { AuthFormView } from '../src/features/account/AuthFormView';
import { SignedInAccountView } from '../src/features/account/SignedInAccountView';
import {
  authStore,
  signInWithOAuthProvider,
  signInWithPassword,
  signOut,
  signUpWithPassword,
} from '../src/services/auth';
import { confirmSignOut } from '../src/services/confirmSignOut';
import { bootstrapSignedInWorkspace } from '../src/services/sessionBootstrap';
import { setActiveOrganizationId } from '../src/services/workspaceSession';

WebBrowser.maybeCompleteAuthSession();

export default function AccountScreen() {
  const params = useLocalSearchParams<{ mode?: 'signin' | 'signup' }>();
  const insets = useSafeAreaInsets();
  const [isAuthenticated, setIsAuthenticated] = useState(authStore.isAuthenticated);
  const [accountInfo, setAccountInfo] = useState(authStore.getAccount());
  const [mode, setMode] = useState<'signin' | 'signup'>(params.mode === 'signin' ? 'signin' : 'signup');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [messageType, setMessageType] = useState<'error' | 'info'>('error');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isJoiningTeam, setIsJoiningTeam] = useState(false);
  const [oauthLoading, setOauthLoading] = useState<string | null>(null);
  const [isSigningOut, setIsSigningOut] = useState(false);

  useEffect(() => {
    return authStore.subscribe((authed) => {
      setIsAuthenticated(authed);
      setAccountInfo(authStore.getAccount());
    });
  }, []);

  useEffect(() => {
    let isMounted = true;
    void (async () => {
      const existing = await getWorkspaceProfile();
      if (isMounted && existing?.pendingInviteCode) {
        setInviteCode(existing.pendingInviteCode);
      }
    })();
    return () => {
      isMounted = false;
    };
  }, []);

  async function redeemInviteCodeForSession(code: string) {
    const result = await api.redeemOrganizationInviteCode(code);
    await setActiveOrganizationId(result.organization.id);
    await saveWorkspaceProfile({
      usageMode: 'join',
      accountMode: 'signedIn',
      joinedOrganizationId: result.organization.id,
      joinedTeamId: result.teamId ?? null,
      pendingInviteCode: null,
    });
    setInviteCode('');
    return result;
  }

  async function completeAuthenticatedSession(accountEmail: string, displayName: string) {
    const existing = await getWorkspaceProfile();
    await saveWorkspaceProfile({ accountMode: 'signedIn', accountEmail, displayName });

    const pendingInviteCode = existing?.pendingInviteCode?.trim();
    if (pendingInviteCode) {
      await redeemInviteCodeForSession(pendingInviteCode);
      router.replace('/(tabs)');
      return;
    }

    await bootstrapSignedInWorkspace();
    router.replace('/(tabs)');
  }

  async function joinTeamFromInviteCode() {
    const normalizedInviteCode = inviteCode.trim();
    if (!normalizedInviteCode) {
      setMessageType('error');
      setMessage('Enter a team invite code.');
      return;
    }

    if (!authStore.isAuthenticated) {
      await saveWorkspaceProfile({
        usageMode: 'join',
        planIntent: 'team',
        pendingInviteCode: normalizedInviteCode,
        accountMode: 'signedOut',
      });
      setMode('signup');
      setMessageType('info');
      setMessage('Invite code saved. Create an account or sign in to join that team.');
      return;
    }

    setIsJoiningTeam(true);
    setMessage(null);
    try {
      const result = await redeemInviteCodeForSession(normalizedInviteCode);
      setMessageType('info');
      setMessage(`Joined ${result.organization.name}.`);
    } catch (e) {
      setMessageType('error');
      setMessage(e instanceof Error ? e.message : 'Unable to join team.');
    } finally {
      setIsJoiningTeam(false);
    }
  }

  async function handleOAuth(provider: 'google' | 'apple') {
    if (!appConfig.isSupabaseConfigured) {
      setMessageType('error');
      setMessage('Auth not configured.');
      return;
    }
    setOauthLoading(provider);
    setMessage(null);
    try {
      const session = await signInWithOAuthProvider(provider);
      if (!session) return;
      const accountEmail = session.user.email ?? '';
      const displayName =
        typeof session.user.user_metadata?.name === 'string'
          ? session.user.user_metadata.name
          : typeof session.user.user_metadata?.full_name === 'string'
            ? session.user.user_metadata.full_name
            : accountEmail.split('@')[0];

      await completeAuthenticatedSession(accountEmail, displayName);
    } catch (e) {
      setMessageType('error');
      setMessage(e instanceof Error ? e.message : 'OAuth sign-in failed.');
    } finally {
      setOauthLoading(null);
    }
  }

  async function submitAccount() {
    if (!appConfig.isSupabaseConfigured) {
      setMessageType('error');
      setMessage('Auth not configured.');
      return;
    }

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setMessageType('error');
      setMessage('Enter a valid email address.');
      return;
    }
    if (password.length < 8) {
      setMessageType('error');
      setMessage('Password must be at least 8 characters.');
      return;
    }

    setIsSubmitting(true);
    setMessage(null);
    try {
      const session =
        mode === 'signup'
          ? await signUpWithPassword(trimmedEmail, password)
          : await signInWithPassword(trimmedEmail, password);

      if (!session) {
        setMessageType('info');
        setMessage('Check your email to confirm your account, then sign in.');
        setMode('signin');
        return;
      }

      const accountEmail = session.user.email ?? trimmedEmail.toLowerCase();
      const displayName =
        typeof session.user.user_metadata?.name === 'string'
          ? session.user.user_metadata.name
          : accountEmail.split('@')[0];

      await completeAuthenticatedSession(accountEmail, displayName);
    } catch (e) {
      setMessageType('error');
      setMessage(e instanceof Error ? e.message : 'Something went wrong. Try again.');
    } finally {
      setIsSubmitting(false);
    }
  }

  async function continueLocal() {
    const existing = await getWorkspaceProfile();
    await saveWorkspaceProfile({ accountMode: 'local', pendingInviteCode: null });
    router.replace(existing?.onboardingCompleted ? '/(tabs)' : '/onboarding');
  }

  async function handleSignOut() {
    if (!(await confirmSignOut())) return;
    setIsSigningOut(true);
    try {
      await signOut();
      await saveWorkspaceProfile({ accountMode: 'signedOut' });
      setMessage(null);
      setMode('signin');
    } catch (e) {
      setMessageType('error');
      setMessage(e instanceof Error ? e.message : 'Sign out failed.');
    } finally {
      setIsSigningOut(false);
    }
  }

  if (isAuthenticated) {
    return (
      <SignedInAccountView
        topInset={insets.top}
        bottomInset={insets.bottom}
        displayName={accountInfo?.displayName}
        email={accountInfo?.email}
        inviteCode={inviteCode}
        onChangeInviteCode={setInviteCode}
        isJoiningTeam={isJoiningTeam}
        onJoinTeam={() => void joinTeamFromInviteCode()}
        message={message}
        isSigningOut={isSigningOut}
        onBackToApp={() => router.replace('/(tabs)')}
        onSignOut={() => void handleSignOut()}
      />
    );
  }

  return (
    <AuthFormView
      topInset={insets.top}
      bottomInset={insets.bottom}
      mode={mode}
      onModeChange={(next) => {
        setMode(next);
        setMessage(null);
      }}
      email={email}
      onChangeEmail={setEmail}
      password={password}
      onChangePassword={setPassword}
      inviteCode={inviteCode}
      onChangeInviteCode={setInviteCode}
      isJoiningTeam={isJoiningTeam}
      onJoinTeam={() => void joinTeamFromInviteCode()}
      oauthLoading={oauthLoading}
      onOAuth={(provider) => void handleOAuth(provider)}
      message={message}
      messageType={messageType}
      isSubmitting={isSubmitting}
      onSubmit={() => void submitAccount()}
      onContinueLocal={() => void continueLocal()}
    />
  );
}
