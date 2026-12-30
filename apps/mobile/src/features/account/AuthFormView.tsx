import { Ionicons } from '@expo/vector-icons';
import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { Text } from '../../components/Text';
import { radius, spacing } from '../../components/theme';
import { appConfig } from '../../config';
import { useAppTheme } from '../../context/ThemeContext';
import { AccountHeader } from './AccountHeader';
import { InvitePanel } from './InvitePanel';

type AuthFormViewProps = {
  topInset: number;
  bottomInset: number;
  mode: 'signin' | 'signup';
  onModeChange: (mode: 'signin' | 'signup') => void;
  email: string;
  onChangeEmail: (value: string) => void;
  password: string;
  onChangePassword: (value: string) => void;
  inviteCode: string;
  onChangeInviteCode: (value: string) => void;
  isJoiningTeam: boolean;
  onJoinTeam: () => void;
  oauthLoading: string | null;
  onOAuth: (provider: 'google' | 'apple') => void;
  message: string | null;
  messageType: 'error' | 'info';
  isSubmitting: boolean;
  onSubmit: () => void;
  onContinueLocal: () => void;
};

export function AuthFormView({
  topInset,
  bottomInset,
  mode,
  onModeChange,
  email,
  onChangeEmail,
  password,
  onChangePassword,
  inviteCode,
  onChangeInviteCode,
  isJoiningTeam,
  onJoinTeam,
  oauthLoading,
  onOAuth,
  message,
  messageType,
  isSubmitting,
  onSubmit,
  onContinueLocal,
}: AuthFormViewProps) {
  const { colors: c } = useAppTheme();
  const [showPassword, setShowPassword] = useState(false);
  const [focusedField, setFocusedField] = useState<'email' | 'password' | null>(null);
  const passwordRef = useRef<TextInput>(null);
  const isSignUp = mode === 'signup';

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: c.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={Platform.OS === 'ios' ? topInset : 0}
    >
      <AccountHeader title={isSignUp ? 'Create your account' : 'Welcome back'} topInset={topInset} />

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: bottomInset + spacing.xxl }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="none"
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.modeToggle, { backgroundColor: c.surfaceAlt, borderColor: c.border }]}>
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: isSignUp }}
            onPress={() => onModeChange('signup')}
            style={[styles.modeTab, isSignUp && [styles.modeTabActive, { backgroundColor: c.surface }]]}
          >
            <Text variant="bodyBold" color={isSignUp ? c.primary : c.textMuted}>Create Account</Text>
          </Pressable>
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: !isSignUp }}
            onPress={() => onModeChange('signin')}
            style={[styles.modeTab, !isSignUp && [styles.modeTabActive, { backgroundColor: c.surface }]]}
          >
            <Text variant="bodyBold" color={!isSignUp ? c.primary : c.textMuted}>Sign In</Text>
          </Pressable>
        </View>

        <InvitePanel
          inviteCode={inviteCode}
          onChangeCode={onChangeInviteCode}
          isJoining={isJoiningTeam}
          isAuthenticated={false}
          onJoin={onJoinTeam}
        />

        <View style={styles.oauthSection}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Continue with Google"
            disabled={oauthLoading !== null}
            onPress={() => onOAuth('google')}
            style={({ pressed }) => [
              styles.oauthButton,
              { backgroundColor: c.surface, borderColor: c.border },
              pressed && { backgroundColor: c.surfaceAlt },
            ]}
          >
            {oauthLoading === 'google' ? (
              <ActivityIndicator size="small" color={c.textSecondary} />
            ) : (
              <>
                <Ionicons name="logo-google" size={20} color="#4285F4" />
                <Text variant="bodyBold" color={c.text}>Continue with Google</Text>
              </>
            )}
          </Pressable>

          {Platform.OS === 'ios' ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Continue with Apple"
              disabled={oauthLoading !== null}
              onPress={() => onOAuth('apple')}
              style={({ pressed }) => [
                styles.oauthButton,
                { backgroundColor: c.text, borderColor: c.text },
                pressed && { opacity: 0.85 },
              ]}
            >
              {oauthLoading === 'apple' ? (
                <ActivityIndicator size="small" color={c.textInverse} />
              ) : (
                <>
                  <Ionicons name="logo-apple" size={20} color={c.textInverse} />
                  <Text variant="bodyBold" color={c.textInverse}>Continue with Apple</Text>
                </>
              )}
            </Pressable>
          ) : null}
        </View>

        <View style={styles.dividerRow}>
          <View style={[styles.dividerLine, { backgroundColor: c.border }]} />
          <Text variant="caption" color={c.textMuted}>or use email</Text>
          <View style={[styles.dividerLine, { backgroundColor: c.border }]} />
        </View>

        {message ? (
          <View
            style={[
              styles.messageBanner,
              {
                backgroundColor: messageType === 'error' ? c.dangerLight : c.infoLight,
                borderColor: messageType === 'error' ? c.danger : c.info,
              },
            ]}
          >
            <Ionicons
              name={messageType === 'error' ? 'alert-circle' : 'information-circle'}
              size={18}
              color={messageType === 'error' ? c.danger : c.info}
            />
            <Text variant="caption" color={messageType === 'error' ? c.dangerDark : c.info} style={styles.messageText}>
              {message}
            </Text>
          </View>
        ) : null}

        <View style={styles.fieldBlock}>
          <Text variant="caption" color={c.textSecondary} style={styles.fieldLabel}>Email</Text>
          <View
            style={[
              styles.inputContainer,
              { borderColor: focusedField === 'email' ? c.primary : c.border, backgroundColor: c.surface },
            ]}
          >
            <Ionicons
              name="mail-outline"
              size={18}
              color={focusedField === 'email' ? c.primary : c.textMuted}
              style={styles.inputIcon}
            />
            <TextInput
              value={email}
              onChangeText={onChangeEmail}
              placeholder="you@example.com"
              placeholderTextColor={c.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
              keyboardType="email-address"
              textContentType="emailAddress"
              returnKeyType="next"
              onSubmitEditing={() => passwordRef.current?.focus()}
              onFocus={() => setFocusedField('email')}
              onBlur={() => setFocusedField(null)}
              style={[styles.textInput, { color: c.text }]}
            />
          </View>
        </View>

        <View style={styles.fieldBlock}>
          <Text variant="caption" color={c.textSecondary} style={styles.fieldLabel}>Password</Text>
          <View
            style={[
              styles.inputContainer,
              { borderColor: focusedField === 'password' ? c.primary : c.border, backgroundColor: c.surface },
            ]}
          >
            <Ionicons
              name="lock-closed-outline"
              size={18}
              color={focusedField === 'password' ? c.primary : c.textMuted}
              style={styles.inputIcon}
            />
            <TextInput
              ref={passwordRef}
              value={password}
              onChangeText={onChangePassword}
              placeholder={isSignUp ? 'Min. 8 characters' : 'Your password'}
              placeholderTextColor={c.textMuted}
              secureTextEntry={!showPassword}
              autoCapitalize="none"
              autoComplete={isSignUp ? 'new-password' : 'current-password'}
              textContentType={isSignUp ? 'newPassword' : 'password'}
              returnKeyType="done"
              onSubmitEditing={onSubmit}
              onFocus={() => setFocusedField('password')}
              onBlur={() => setFocusedField(null)}
              style={[styles.textInput, { color: c.text }]}
            />
            <Pressable
              onPress={() => setShowPassword((prev) => !prev)}
              hitSlop={8}
              style={styles.eyeButton}
              accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
            >
              <Ionicons name={showPassword ? 'eye-off-outline' : 'eye-outline'} size={20} color={c.textMuted} />
            </Pressable>
          </View>
        </View>

        <Pressable
          accessibilityRole="button"
          disabled={!appConfig.isSupabaseConfigured || isSubmitting}
          onPress={onSubmit}
          style={({ pressed }) => [
            styles.submitButton,
            { backgroundColor: c.primary },
            pressed && { backgroundColor: c.primaryPressed },
            (isSubmitting || !appConfig.isSupabaseConfigured) && styles.submitDisabled,
          ]}
        >
          {isSubmitting ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <View style={styles.submitInner}>
              <Text variant="bodyBold" color="#FFFFFF">{isSignUp ? 'Create Account' : 'Sign In'}</Text>
              <Ionicons name="arrow-forward" size={18} color="#FFFFFF" />
            </View>
          )}
        </Pressable>

        <View style={styles.dividerRow}>
          <View style={[styles.dividerLine, { backgroundColor: c.border }]} />
        </View>

        <Pressable
          accessibilityRole="button"
          onPress={onContinueLocal}
          style={({ pressed }) => [
            styles.localButton,
            { borderColor: c.border, backgroundColor: pressed ? c.surfaceAlt : c.surface },
          ]}
        >
          <View style={styles.localButtonInner}>
            <Ionicons name="phone-portrait-outline" size={20} color={c.textSecondary} />
            <View style={styles.localTextBlock}>
              <Text variant="bodyBold" color={c.text}>Continue without account</Text>
              <Text variant="caption" color={c.textMuted}>Full offline access. Sync later.</Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={c.textMuted} />
          </View>
        </Pressable>

        <Text variant="caption" color={c.textMuted} style={styles.footerText}>
          By continuing you agree to our Terms of Service and Privacy Policy.
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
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
  modeToggle: {
    flexDirection: 'row',
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: 3,
  },
  modeTab: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: spacing.md,
    borderRadius: radius.md,
  },
  modeTabActive: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 3,
    elevation: 2,
  },
  oauthSection: { gap: spacing.sm },
  oauthButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.xs,
  },
  dividerLine: { flex: 1, height: 1 },
  messageBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  messageText: { flex: 1, lineHeight: 18 },
  fieldBlock: { gap: spacing.xs },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.3,
    marginLeft: spacing.xs,
  },
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 50,
    borderWidth: 1.5,
    borderRadius: radius.md,
  },
  inputIcon: { marginLeft: spacing.md },
  textInput: {
    flex: 1,
    minHeight: 50,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: 15,
  },
  eyeButton: { padding: spacing.md },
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
  submitDisabled: { opacity: 0.5 },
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
  footerText: {
    textAlign: 'center',
    fontSize: 11,
    lineHeight: 16,
    paddingTop: spacing.sm,
  },
});
