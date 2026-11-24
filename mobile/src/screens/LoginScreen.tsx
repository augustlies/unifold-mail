import { M3Card } from '../components/m3/M3Card';
import { M3Button } from '../components/m3/M3Button';
/**
 * 归一（Unifold）安卓登录页：服务器地址 + 账号密码 →（服务端要求时）两步验证。
 *
 * 只用 `Primitives.tsx` 的 M3 控件与 `tokens.ts` 的语义颜色；触控目标 ≥48dp，字号走
 * `typeScale`（随系统字体缩放），随系统深浅色切换，边到边留白走安全区 insets。
 * 密码只看不回显；动态码与恢复码不落存储、不打日志。
 */
import { useEffect, useState } from 'react';
import {
  ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Eye, EyeOff } from 'lucide-react-native';

import { useAuthStore, type AuthErrorKey, type AuthStore } from '../auth/authStore';
import { isSupportedServerUrl } from '../auth/secureSession';
import { BrandMark } from '../components/BrandMark';
import { KiroweenDecor } from '../components/KiroweenDecor';
import { M3TextField } from '../components/m3/M3TextField';
import { t } from '../i18n/mobileI18n';
import { useHeadingStyle, useTheme } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, RADIUS, space, type ThemeColors } from '../theme/tokens';
import { fontFamily, typeScale } from '../theme/typography';

export interface LoginScreenProps {
  /** 登录状态机；缺省用 App 全局那一个（测试与预览可注入）。 */
  store?: AuthStore;
  /** 登录成功（含两步验证通过）后的回调，后续卡接导航。 */
  onAuthenticated?: () => void;
}

export function LoginScreen({ store = useAuthStore, onAuthenticated }: LoginScreenProps) {
  const { colors } = useTheme();
  const headingStyle = useHeadingStyle();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const compact = height < 720;
  const { phase, busy, error, serverUrl: savedServer, username: savedUser, login, verifyTotp, backToAccount } = store();
  const [serverUrl, setServerUrl] = useState(savedServer);
  const [username, setUsername] = useState(savedUser);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState(false);
  const [urlError, setUrlError] = useState<string | null>(null);

  useEffect(() => {
    if (phase === 'authenticated') onAuthenticated?.();
  }, [phase, onAuthenticated]);

  // 阶段切换时复位：进两步验证清空动态码；退回账号步骤时用状态机里的地址与用户名预填。
  useEffect(() => {
    if (phase === 'totp_required') {
      setCode('');
      setRecovery(false);
    }
    if (phase === 'anonymous') {
      setUsername(savedUser);
      setServerUrl(savedServer);
    }
  }, [phase, savedUser, savedServer]);

  const digits = recovery ? code.replace(/[^0-9a-zA-Z]/g, '') : code.replace(/\D/g, '');
  const codeReady = recovery ? digits.length === 8 : digits.length === 6;
  const canSubmit = serverUrl.trim().length > 0 && username.trim().length > 0 && password.length > 0 && !busy;

  const submitCredentials = () => {
    if (!canSubmit) return;
    if (!isSupportedServerUrl(serverUrl)) return setUrlError(t('mobile.login.serverUrlInvalid'));
    setUrlError(null);
    void login({ serverUrl, username, password });
  };

  if (phase === 'checking') {
    return (
      <View
        style={[styles.checking, { backgroundColor: colors.background, paddingTop: insets.top, paddingBottom: insets.bottom }]}
      >
        <BrandMark size={56} />
        <Text accessibilityRole="header" style={[headingStyle(typeScale.titleLarge, t('app.brand')), { color: colors.text }]}>{t('app.brand')}</Text>
        <ActivityIndicator color={colors.accent} accessibilityLabel={t('login.checking')} />
        <Text style={[typeScale.bodyMedium, { color: colors.textMuted }]}>{t('login.checking')}</Text>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={[styles.root, { backgroundColor: colors.background, paddingBottom: insets.bottom }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <KiroweenDecor variant="login" />
      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          {
            gap: compact ? space.sm : space.lg,
            paddingTop: insets.top + (compact ? space.sm : space.xl),
            paddingBottom: compact ? space.sm : space.xl,
            paddingLeft: space.lg + insets.left,
            paddingRight: space.lg + insets.right,
          },
        ]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <View testID="login-brand" style={[styles.brand, compact && styles.brandCompact]}>
          <BrandMark size={compact ? 40 : 64} />
            <Text accessibilityRole="header" style={[headingStyle(compact ? typeScale.titleLarge : typeScale.headlineSmall, t('app.brand')), { color: colors.text }]}>
            {t('app.brand')}
          </Text>
          <Text numberOfLines={compact ? 2 : undefined} style={[typeScale.bodyMedium, styles.center, { color: colors.textMuted }]}>{t('app.tagline')}</Text>
        </View>

        <M3Card variant="elevated"><View style={[styles.card, compact && styles.cardCompact]}>
          {phase === 'totp_required' ? (
            <>
              <Text accessibilityRole="header" style={[typeScale.titleLarge, { color: colors.text }]}>
                {t('login.totpTitle')}
              </Text>
              <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('login.totpHint')}</Text>
              <View style={styles.accountRow}>
                <Text style={[typeScale.labelMedium, { color: colors.textMuted }]}>{t('mobile.login.account')}</Text>
                <Text numberOfLines={1} style={[typeScale.bodyLarge, styles.mono, { color: colors.text }]}>
                  {username}
                </Text>
              </View>
              <CodeField
                value={code}
                onChange={setCode}
                recovery={recovery}
                label={recovery ? t('login.recoveryCode') : t('login.code')}
                hint={recovery ? t('login.recoveryHint') : undefined}
                colors={colors}
              />
              <M3Button
                label={busy ? t('login.verifying') : t('login.verify')} busy={busy}
                onPress={() => codeReady && !busy && void verifyTotp(code, recovery)}
                disabled={!codeReady || busy} testID="totp-submit"
              />
              <AuthError error={error} colors={colors} />
              <M3Button
                label={recovery ? t('login.useTotp') : t('login.useRecovery')} variant="text"
                onPress={() => { setRecovery(!recovery); setCode(''); }} testID="totp-toggle-recovery"
              />
              <M3Button
                label={t('mobile.login.backToAccount')} variant="text"
                onPress={() => { backToAccount(); setPassword(''); }} testID="totp-back"
              />
            </>
          ) : (
            <>
              <Text accessibilityRole="header" style={[typeScale.titleLarge, { color: colors.text }]}>
                {t('login.title')}
              </Text>
              <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('login.subtitle')}</Text>
              <M3TextField
                label={t('mobile.login.serverUrl')} hint={t('mobile.login.serverUrlHint')} error={urlError}
                value={serverUrl} onChangeText={(value) => { setServerUrl(value); setUrlError(null); }}
                accessibilityHint={urlError ?? t('mobile.login.serverUrlHint')} placeholder="https://mail.example.com" keyboardType="url" autoCapitalize="none" autoCorrect={false}
                autoComplete="url" returnKeyType="next" testID="login-server-url"
              />
              <M3TextField
                label={t('login.username')} value={username} onChangeText={setUsername}
                autoCapitalize="none" autoCorrect={false} autoComplete="username" returnKeyType="next"
                testID="login-username"
              />
              <View style={styles.passwordBlock}>
                <M3TextField
                  label={t('login.password')} value={password} onChangeText={setPassword}
                  secureTextEntry={!showPassword} autoCapitalize="none" autoCorrect={false}
                  autoComplete="current-password" returnKeyType="go" onSubmitEditing={submitCredentials}
                  testID="login-password"
                />
                <PasswordToggle visible={showPassword} onPress={() => setShowPassword(!showPassword)} colors={colors} />
              </View>
              <M3Button
                label={busy ? t('login.submitting') : t('login.submit')} busy={busy}
                onPress={submitCredentials} disabled={!canSubmit} testID="login-submit"
              />
              <AuthError error={error} colors={colors} />
            </>
          )}
        </View></M3Card>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/** 登录/验证失败提示：读屏器即时播报，颜色只走 destructive。 */
function AuthError({ error, colors }: { error: AuthErrorKey | null; colors: ThemeColors }) {
  if (!error) return null;
  return (
    <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[typeScale.bodySmall, { color: colors.destructive }]}>
      {t(error)}
    </Text>
  );
}

/** 密码显隐开关：48dp 触控区，读屏标签随状态切换。 */
function PasswordToggle({ visible, onPress, colors }: { visible: boolean; onPress: () => void; colors: ThemeColors }) {
  const Icon = visible ? EyeOff : Eye;
  const label = t(visible ? 'mobile.login.hidePassword' : 'mobile.login.showPassword');
  return (
    <Pressable
      onPress={onPress}
      testID="login-toggle-password"
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: visible }}
      style={({ pressed }) => [styles.toggle, { opacity: pressed ? 0.7 : 1 }]}
    >
      <Icon size={18} color={colors.accent} />
      <Text style={[typeScale.labelLarge, { color: colors.accent }]}>{label}</Text>
    </Pressable>
  );
}

/** 动态码输入：等宽居中，6 位数字或 8 位恢复码（`XXXX-XXXX`）。 */
function CodeField({ value, onChange, recovery, label, hint, colors }: {
  value: string;
  onChange: (next: string) => void;
  recovery: boolean;
  label: string;
  hint?: string;
  colors: ThemeColors;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.field}>
      <Text style={[typeScale.labelMedium, { color: colors.textMuted }]}>{label}</Text>
      <View style={[styles.inputFrame, {
        backgroundColor: colors.surface,
        borderColor: focused ? colors.accent : colors.inputBorder,
        borderWidth: focused ? 2 : 1,
      }]}>
        <TextInput
          value={value} onChangeText={onChange} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          placeholder={recovery ? 'A1B2-C3D4' : '123456'} placeholderTextColor={colors.textFaint}
          keyboardType={recovery ? 'default' : 'number-pad'} autoComplete="one-time-code"
          autoCapitalize={recovery ? 'characters' : 'none'} autoCorrect={false} maxLength={recovery ? 9 : 6}
          accessibilityLabel={label} accessibilityHint={hint} testID="totp-code"
          style={[typeScale.titleLarge, styles.codeText, { color: colors.text }]}
        />
      </View>
      {hint ? <Text style={[typeScale.bodySmall, { color: colors.textFaint }]}>{hint}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  scroll: { flexGrow: 1, justifyContent: 'center', gap: space.lg },
  brand: { alignItems: 'center', gap: space.xs },
  brandCompact: { gap: 2 },
  card: { gap: space.md },
  cardCompact: { gap: space.sm },
  center: { textAlign: 'center' },
  mono: { fontFamily: fontFamily.mono },
  checking: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md, paddingHorizontal: space.lg },
  accountRow: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', gap: space.sm },
  passwordBlock: { gap: space.xs },
  toggle: { minHeight: MIN_TOUCH_SIZE, minWidth: MIN_TOUCH_SIZE, flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: space.xs, paddingRight: space.md },
  field: { gap: space.xs, alignSelf: 'stretch' },
  inputFrame: { minHeight: MIN_TOUCH_SIZE, borderRadius: RADIUS, paddingHorizontal: space.md, justifyContent: 'center' },
  codeText: { fontFamily: fontFamily.mono, textAlign: 'center', letterSpacing: 6, paddingVertical: space.md },
});
